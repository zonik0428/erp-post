<?php
declare(strict_types=1);

use Greenter\Model\Client\Client;
use Greenter\Model\Company\Address;
use Greenter\Model\Company\Company;
use Greenter\Model\Sale\FormaPagos\FormaPagoContado;
use Greenter\Model\Sale\Invoice;
use Greenter\Model\Sale\Legend;
use Greenter\Model\Sale\Note;
use Greenter\Model\Sale\SaleDetail;
use Greenter\Report\XmlUtils;
use Greenter\See;
use Greenter\Ws\Services\SunatEndpoints;
use Greenter\XMLSecLibs\Certificate\X509Certificate;

ini_set('display_errors', '0');

function respondJson(array $payload, int $exitCode = 0): void {
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit($exitCode);
}

$autoload = __DIR__ . '/vendor/autoload.php';
if (!file_exists($autoload)) {
    respondJson([
        'ok' => false,
        'missingEngine' => true,
        'pseStatus' => 'pending_send',
        'error' => 'Falta instalar dependencias PHP de Greenter (sunat/vendor). En Railway se instalan automáticamente mediante Dockerfile.',
    ], 0);
}
require $autoload;

function numberToSpanishWords(float $amount): string {
    $intPart = (int) floor($amount);
    $cents = (int) round(($amount - $intPart) * 100);
    if ($cents >= 100) {
        $intPart += 1;
        $cents = 0;
    }

    $units = ['', 'UN', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE'];
    $teens = ['DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISEIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE'];
    $tens = ['', '', 'VEINTE', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
    $hundreds = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];

    $convertGroup = static function (int $n) use ($units, $teens, $tens, $hundreds): string {
        if ($n === 0) return '';
        if ($n === 100) return 'CIEN';
        $parts = [];
        $c = intdiv($n, 100);
        $r = $n % 100;
        if ($c > 0) $parts[] = $hundreds[$c];
        if ($r >= 10 && $r <= 19) {
            $parts[] = $teens[$r - 10];
        } elseif ($r >= 21 && $r <= 29) {
            $parts[] = 'VEINTI' . $units[$r - 20];
        } else {
            $d = intdiv($r, 10);
            $u = $r % 10;
            if ($d > 0 && $u > 0) {
                $parts[] = $tens[$d] . ' Y ' . $units[$u];
            } elseif ($d > 0) {
                $parts[] = $tens[$d];
            } elseif ($u > 0) {
                $parts[] = $units[$u];
            }
        }
        return trim(implode(' ', $parts));
    };

    if ($intPart === 0) {
        $words = 'CERO';
    } else {
        $parts = [];
        $millions = intdiv($intPart, 1000000);
        $remMillions = $intPart % 1000000;
        if ($millions > 0) {
            $parts[] = $millions === 1 ? 'UN MILLON' : $convertGroup($millions) . ' MILLONES';
        }
        $thousands = intdiv($remMillions, 1000);
        $rest = $remMillions % 1000;
        if ($thousands > 0) {
            $parts[] = $thousands === 1 ? 'MIL' : $convertGroup($thousands) . ' MIL';
        }
        if ($rest > 0) {
            $parts[] = $convertGroup($rest);
        }
        $words = trim(implode(' ', $parts));
    }

    return sprintf('%s CON %02d/100 SOLES', $words, $cents);
}

function generateBetaTestPem(): string {
    $privKey = openssl_pkey_new([
        'private_key_bits' => 2048,
        'private_key_type' => OPENSSL_KEYTYPE_RSA,
    ]);
    if ($privKey === false) {
        throw new RuntimeException('No se pudo inicializar OpenSSL para certificado de prueba Beta.');
    }
    $csr = openssl_csr_new([
        'countryName' => 'PE',
        'stateOrProvinceName' => 'Lima',
        'localityName' => 'Lima',
        'organizationName' => 'SUNAT BETA PRUEBAS',
        'commonName' => '20000000001',
    ], $privKey, ['digest_alg' => 'sha256']);
    if ($csr === false) {
        throw new RuntimeException('No se pudo crear CSR de prueba Beta.');
    }
    $x509 = openssl_csr_sign($csr, null, $privKey, 365, ['digest_alg' => 'sha256']);
    if ($x509 === false) {
        throw new RuntimeException('No se pudo firmar certificado de prueba Beta.');
    }
    $certOut = '';
    $keyOut = '';
    openssl_x509_export($x509, $certOut);
    openssl_pkey_export($privKey, $keyOut);
    return $keyOut . "\n" . $certOut;
}

function convertPfxToPemWithOpenSslCli(string $pfxBinary, string $password, string $rucEmisor): string {
    $tmpFile = tempnam(sys_get_temp_dir(), 'sunat_pfx_');
    if ($tmpFile === false) {
        throw new RuntimeException('No se pudo crear archivo temporal para leer el CDT.');
    }
    @chmod($tmpFile, 0600);
    file_put_contents($tmpFile, $pfxBinary);

    $lastErr = '';
    $openedWithoutKey = false;
    try {
        foreach (['-legacy', ''] as $legacyFlag) {
            $cmd = 'openssl pkcs12 ' . ($legacyFlag !== '' ? $legacyFlag . ' ' : '')
                . '-in ' . escapeshellarg($tmpFile) . ' -nodes -passin stdin';
            $descriptors = [
                0 => ['pipe', 'r'],
                1 => ['pipe', 'w'],
                2 => ['pipe', 'w'],
            ];
            $proc = proc_open($cmd, $descriptors, $pipes);
            if (!is_resource($proc)) continue;
            fwrite($pipes[0], $password . "\n");
            fclose($pipes[0]);
            $stdout = stream_get_contents($pipes[1]) ?: '';
            $stderr = stream_get_contents($pipes[2]) ?: '';
            fclose($pipes[1]);
            fclose($pipes[2]);
            $exit = proc_close($proc);
            if ($exit === 0) {
                $hasCert = str_contains($stdout, 'BEGIN CERTIFICATE');
                $hasKey = str_contains($stdout, 'PRIVATE KEY');
                if ($hasCert && $hasKey) {
                    return $stdout;
                }
                if ($hasCert && !$hasKey) {
                    $openedWithoutKey = true;
                }
            }
            if (trim($stderr) !== '') {
                $lastErr = $stderr;
            }
        }

        if ($openedWithoutKey) {
            throw new RuntimeException(
                "El archivo .pfx/.p12 del RUC {$rucEmisor} se abrió, pero NO contiene la clave privada. Exporta el certificado marcando 'Exportar la clave privada' o usa el .pfx/.p12 original del CDT."
            );
        }

        $errLower = strtolower($lastErr);
        if (
            str_contains($errLower, 'mac verify error') ||
            str_contains($errLower, 'invalid password') ||
            str_contains($errLower, 'bad decrypt')
        ) {
            throw new RuntimeException(
                "Contraseña incorrecta del certificado .pfx/.p12 para el RUC {$rucEmisor}. Revisa SUNAT_CERT_PASSWORD_{$rucEmisor} en Railway (distingue mayúsculas/minúsculas y no confundir con la Clave SOL o clave del ZIP)."
            );
        }
        if (
            str_contains($errLower, 'wrong tag') ||
            str_contains($errLower, 'expecting') ||
            str_contains($errLower, 'nested asn1') ||
            str_contains($errLower, 'not enough data')
        ) {
            throw new RuntimeException(
                "El contenido de SUNAT_CERT_PFX_B64_{$rucEmisor} está incompleto o no es un .pfx/.p12 válido (verifica que copiaste todo el Base64 hasta el final)."
            );
        }
        $cleanDetail = trim(preg_replace('/\s+/', ' ', str_replace($tmpFile, 'cert.pfx', $lastErr)) ?? '');
        if (strlen($cleanDetail) > 180) {
            $cleanDetail = substr($cleanDetail, 0, 180) . '...';
        }
        $detailSuffix = $cleanDetail !== '' ? " Detalle OpenSSL: {$cleanDetail}" : '';
        throw new RuntimeException(
            "No se pudo abrir el certificado .pfx/.p12 del RUC {$rucEmisor}. Verifica SUNAT_CERT_PFX_B64_{$rucEmisor} y SUNAT_CERT_PASSWORD_{$rucEmisor}.{$detailSuffix}"
        );
    } finally {
        @unlink($tmpFile);
    }
}

function resolveEnvForRuc(string $baseKey, string $rucEmisor, bool $rawValue = false): string {
    if (preg_match('/^\d{11}$/', $rucEmisor) === 1) {
        $val = getenv($baseKey . '_' . $rucEmisor);
        if ($val !== false) {
            $resolved = $rawValue ? (string) $val : trim((string) $val);
            if ($resolved !== '') {
                return $resolved;
            }
        }
    }
    $globalRuc = preg_replace('/\D/', '', (string) (getenv('SUNAT_RUC') ?: ''));
    if ($globalRuc === '' || $globalRuc === $rucEmisor) {
        $val = getenv($baseKey);
        if ($val !== false) {
            return $rawValue ? (string) $val : trim((string) $val);
        }
    }
    return '';
}

function resolveCertificatePem(bool $isBeta, string $rucEmisor): string {
    $pemB64 = resolveEnvForRuc('SUNAT_CERT_PEM_B64', $rucEmisor);
    if ($pemB64 !== '') {
        $cleanPemB64 = preg_replace('/\s+/', '', preg_replace('/^data:[^;]+;base64,/i', '', $pemB64) ?? '') ?? '';
        $decoded = base64_decode($cleanPemB64, true);
        if ($decoded !== false && str_contains($decoded, 'BEGIN CERTIFICATE') && str_contains($decoded, 'PRIVATE KEY')) {
            return $decoded;
        }
        throw new RuntimeException("El certificado PEM para el RUC {$rucEmisor} no es válido.");
    }

    $hasSpecificPfx = trim((string) (getenv('SUNAT_CERT_PFX_B64_' . $rucEmisor) ?: '')) !== '';
    $pfxB64 = resolveEnvForRuc('SUNAT_CERT_PFX_B64', $rucEmisor);
    $specificPassRaw = getenv('SUNAT_CERT_PASSWORD_' . $rucEmisor);
    $pfxPass = $hasSpecificPfx
        ? ($specificPassRaw !== false ? trim((string) $specificPassRaw) : '')
        : resolveEnvForRuc('SUNAT_CERT_PASSWORD', $rucEmisor);

    if ($pfxB64 !== '') {
        $cleanPfxB64 = preg_replace('/\s+/', '', preg_replace('/^data:[^;]+;base64,/i', '', $pfxB64) ?? '') ?? '';
        $pfxBin = base64_decode($cleanPfxB64, true);
        if ($pfxBin === false || $pfxBin === '') {
            throw new RuntimeException("El certificado PFX/P12 (Base64) para el RUC {$rucEmisor} no es válido.");
        }
        if (str_starts_with($pfxBin, "PK\x03\x04")) {
            throw new RuntimeException(
                "El archivo en SUNAT_CERT_PFX_B64_{$rucEmisor} es un .ZIP. Descomprímelo primero y sube en Base64 el archivo .pfx o .p12 que viene dentro."
            );
        }
        if (str_contains($pfxBin, 'BEGIN CERTIFICATE') && str_contains($pfxBin, 'PRIVATE KEY')) {
            return $pfxBin;
        }
        if ($hasSpecificPfx && $pfxPass === '') {
            throw new RuntimeException(
                "Falta configurar SUNAT_CERT_PASSWORD_{$rucEmisor} en Railway para abrir el certificado del RUC {$rucEmisor}."
            );
        }
        try {
            $cert = new X509Certificate($pfxBin, $pfxPass);
            return $cert->getPrivateKey() . "\n" . $cert->getPublicKey();
        } catch (Throwable $e) {
            return convertPfxToPemWithOpenSslCli($pfxBin, $pfxPass, $rucEmisor);
        }
    }

    if ($isBeta) {
        return generateBetaTestPem();
    }

    throw new RuntimeException(
        "Falta el CDT en Railway para el RUC {$rucEmisor}. Configura SUNAT_CERT_PFX_B64_{$rucEmisor} y SUNAT_CERT_PASSWORD_{$rucEmisor}."
    );
}

try {
    $rawInput = stream_get_contents(STDIN);
    if ($rawInput === false || trim($rawInput) === '') {
        respondJson(['ok' => false, 'pseStatus' => 'observed', 'error' => 'Payload vacío para SUNAT.']);
    }

    $input = json_decode($rawInput, true, 512, JSON_THROW_ON_ERROR);
    if (!is_array($input)) {
        respondJson(['ok' => false, 'pseStatus' => 'observed', 'error' => 'JSON inválido para SUNAT.']);
    }

    $mode = ($input['mode'] ?? 'beta') === 'prod' ? 'prod' : 'beta';
    $isBeta = $mode === 'beta';

    $companyData = is_array($input['company'] ?? null) ? $input['company'] : [];
    $companyRuc = preg_replace('/\D/', '', (string) ($companyData['ruc'] ?? ''));
    $envGlobalRuc = preg_replace('/\D/', '', (string) (getenv('SUNAT_RUC') ?: ''));
    $targetRuc = strlen($companyRuc) === 11 ? $companyRuc : $envGlobalRuc;

    $envSolUser = $targetRuc !== '' ? resolveEnvForRuc('SUNAT_SOL_USER', $targetRuc) : trim((string) (getenv('SUNAT_SOL_USER') ?: ''));
    $envSolPass = $targetRuc !== '' ? resolveEnvForRuc('SUNAT_SOL_PASS', $targetRuc) : (string) (getenv('SUNAT_SOL_PASS') ?: '');

    $usedBetaDemoRuc = false;
    if ($isBeta && ($envSolUser === '' || $envSolPass === '')) {
        $rucEmisor = '20000000001';
        $solUser = 'MODDATOS';
        $solPass = 'moddatos';
        $usedBetaDemoRuc = true;
    } else {
        $rucEmisor = strlen($targetRuc) === 11 ? $targetRuc : $envGlobalRuc;
        if (strlen($rucEmisor) !== 11) {
            throw new RuntimeException('El RUC emisor debe tener 11 dígitos.');
        }
        $solUser = $envSolUser;
        if (str_starts_with($solUser, $rucEmisor) && strlen($solUser) > 11) {
            $solUser = substr($solUser, 11);
        }
        $solPass = $envSolPass;
        if ($solUser === '' || $solPass === '') {
            throw new RuntimeException(
                "Falta Usuario Secundario SOL en Railway para el RUC {$rucEmisor} (SUNAT_SOL_USER_{$rucEmisor} y SUNAT_SOL_PASS_{$rucEmisor})."
            );
        }
    }

    $pemCert = resolveCertificatePem($isBeta, $rucEmisor);

    $see = new See();
    $see->setCertificate($pemCert);
    $see->setService($isBeta ? SunatEndpoints::FE_BETA : SunatEndpoints::FE_PRODUCCION);
    $see->setClaveSOL($rucEmisor, $solUser, $solPass);

    $ubigeo = preg_replace('/\D/', '', (string) ($companyData['ubigeo'] ?? '150801')) ?: '150801';
    $departamento = mb_strtoupper(trim((string) ($companyData['department'] ?? 'LIMA')) ?: 'LIMA');
    $provincia = mb_strtoupper(trim((string) ($companyData['province'] ?? 'HUAURA')) ?: 'HUAURA');
    $distrito = mb_strtoupper(trim((string) ($companyData['district'] ?? 'HUACHO')) ?: 'HUACHO');

    $address = (new Address())
        ->setUbigueo(substr($ubigeo, 0, 6))
        ->setDepartamento(mb_substr($departamento, 0, 50))
        ->setProvincia(mb_substr($provincia, 0, 50))
        ->setDistrito(mb_substr($distrito, 0, 50))
        ->setUrbanizacion('-')
        ->setDireccion(mb_substr(trim((string) ($companyData['fiscalAddress'] ?? 'AV. GRAU NRO. 273 HUACHO')) ?: 'AV. GRAU NRO. 273 HUACHO', 0, 180))
        ->setCodLocal((string) ($companyData['establishmentCode'] ?? '0000'));

    $company = (new Company())
        ->setRuc($rucEmisor)
        ->setRazonSocial(mb_substr(trim((string) ($companyData['businessName'] ?? 'EMPRESA EMISORA')) ?: 'EMPRESA EMISORA', 0, 140))
        ->setNombreComercial(mb_substr(trim((string) ($companyData['tradeName'] ?? $companyData['businessName'] ?? 'EMPRESA')) ?: 'EMPRESA', 0, 120))
        ->setAddress($address);

    $custData = is_array($input['customer'] ?? null) ? $input['customer'] : [];
    $rawCustType = (string) ($custData['docType'] ?? 'varios');
    $clientTipoDoc = match ($rawCustType) {
        '6', 'ruc' => '6',
        '1', 'dni' => '1',
        '4', 'ce' => '4',
        default => '0',
    };
    $clientNumDoc = trim((string) ($custData['docNumber'] ?? '00000000'));
    if ($clientTipoDoc === '0' || $clientNumDoc === '' || $clientNumDoc === '-') {
        $clientTipoDoc = '0';
        $clientNumDoc = '00000000';
    }
    $clientName = mb_substr(trim((string) ($custData['name'] ?? 'CLIENTES VARIOS')) ?: 'CLIENTES VARIOS', 0, 150);

    $client = (new Client())
        ->setTipoDoc($clientTipoDoc)
        ->setNumDoc($clientNumDoc)
        ->setRznSocial($clientName);

    $docTypeKey = (string) ($input['documentType'] ?? 'boleta');
    $tipoDocCode = match ($docTypeKey) {
        'factura' => '01',
        'nota_credito' => '07',
        default => '03',
    };
    $serie = strtoupper(trim((string) ($input['series'] ?? 'B001')));
    $correlativo = (string) ((int) ($input['correlative'] ?? 1));
    $issueDate = new DateTimeImmutable('now', new DateTimeZone('America/Lima'));

    $rawItems = is_array($input['items'] ?? null) ? $input['items'] : [];
    if (count($rawItems) === 0) {
        throw new RuntimeException('El comprobante no tiene ítems para enviar a SUNAT.');
    }

    $details = [];
    $sumGravada = 0.0;
    $sumIgv = 0.0;
    $sumTotal = 0.0;

    foreach ($rawItems as $it) {
        $qty = max(0.001, round((float) ($it['quantity'] ?? 1), 3));
        $lineTotal = max(0.01, round((float) ($it['lineTotal'] ?? 0), 2));
        $baseItem = round($lineTotal / 1.18, 2);
        $igvItem = round($lineTotal - $baseItem, 2);
        $precioUnitario = round($lineTotal / $qty, 4);
        $valorUnitario = round($baseItem / $qty, 6);

        $sumGravada = round($sumGravada + $baseItem, 2);
        $sumIgv = round($sumIgv + $igvItem, 2);
        $sumTotal = round($sumTotal + $lineTotal, 2);

        $detail = (new SaleDetail())
            ->setCodProducto(mb_substr(trim((string) ($it['code'] ?? 'PROD')) ?: 'PROD', 0, 30))
            ->setUnidad(((string) ($it['unit'] ?? 'NIU')) === 'KGM' ? 'KGM' : 'NIU')
            ->setCantidad($qty)
            ->setDescripcion(mb_substr(trim((string) ($it['description'] ?? 'PRODUCTO')) ?: 'PRODUCTO', 0, 200))
            ->setMtoBaseIgv($baseItem)
            ->setPorcentajeIgv(18.00)
            ->setIgv($igvItem)
            ->setTipAfeIgv('10')
            ->setTotalImpuestos($igvItem)
            ->setMtoValorVenta($baseItem)
            ->setMtoValorUnitario($valorUnitario)
            ->setMtoPrecioUnitario($precioUnitario);

        $details[] = $detail;
    }

    $legend = (new Legend())
        ->setCode('1000')
        ->setValue(numberToSpanishWords($sumTotal));

    if ($tipoDocCode === '07') {
        $rel = is_array($input['relatedDoc'] ?? null) ? $input['relatedDoc'] : [];
        $relTipo = (($rel['documentType'] ?? 'boleta') === 'factura') ? '01' : '03';
        $relSerie = strtoupper(trim((string) ($rel['series'] ?? 'B001')));
        $relNum = (string) ((int) ($rel['correlative'] ?? 1));
        $motivo = mb_substr(trim((string) ($rel['reason'] ?? 'ANULACION DE LA OPERACION')) ?: 'ANULACION DE LA OPERACION', 0, 200);

        $document = (new Note())
            ->setUblVersion('2.1')
            ->setTipoDoc('07')
            ->setSerie($serie)
            ->setCorrelativo($correlativo)
            ->setFechaEmision($issueDate)
            ->setTipDocAfectado($relTipo)
            ->setNumDocfectado($relSerie . '-' . $relNum)
            ->setCodMotivo('01')
            ->setDesMotivo($motivo)
            ->setTipoMoneda('PEN')
            ->setCompany($company)
            ->setClient($client)
            ->setMtoOperGravadas($sumGravada)
            ->setMtoIGV($sumIgv)
            ->setTotalImpuestos($sumIgv)
            ->setMtoImpVenta($sumTotal)
            ->setDetails($details)
            ->setLegends([$legend]);
    } else {
        $invoice = (new Invoice())
            ->setUblVersion('2.1')
            ->setTipoOperacion('0101')
            ->setTipoDoc($tipoDocCode)
            ->setSerie($serie)
            ->setCorrelativo($correlativo)
            ->setFechaEmision($issueDate)
            ->setTipoMoneda('PEN')
            ->setCompany($company)
            ->setClient($client)
            ->setMtoOperGravadas($sumGravada)
            ->setMtoIGV($sumIgv)
            ->setTotalImpuestos($sumIgv)
            ->setValorVenta($sumGravada)
            ->setSubTotal($sumTotal)
            ->setMtoImpVenta($sumTotal)
            ->setDetails($details)
            ->setLegends([$legend]);

        if ($tipoDocCode === '01') {
            $invoice->setFormaPago(new FormaPagoContado());
        }
        $document = $invoice;
    }

    $result = $see->send($document);
    $signedXml = $see->getFactory()->getLastXml() ?: '';
    $hash = '';
    if ($signedXml !== '') {
        try {
            $hash = (string) ((new XmlUtils())->getHashSign($signedXml) ?? '');
        } catch (Throwable $ignored) {
            $hash = '';
        }
    }
    $xmlGzipB64 = $signedXml !== '' ? base64_encode(gzencode($signedXml, 9) ?: '') : '';

    $fechaYmd = $issueDate->format('Y-m-d');
    $qrString = sprintf(
        '%s|%s|%s|%s|%.2f|%.2f|%s|%s|%s|%s|',
        $rucEmisor,
        $tipoDocCode,
        $serie,
        $correlativo,
        $sumIgv,
        $sumTotal,
        $fechaYmd,
        $clientTipoDoc,
        $clientNumDoc,
        $hash
    );

    if (!$result->isSuccess()) {
        $err = $result->getError();
        $errCode = $err ? (string) $err->getCode() : 'ERR';
        $errMsg = $err ? (string) $err->getMessage() : 'SUNAT rechazó o no pudo procesar el envío.';
        respondJson([
            'ok' => false,
            'acceptedBySunat' => false,
            'sunatCode' => $errCode,
            'pseStatus' => 'observed',
            'pseMessage' => mb_substr("SUNAT ($errCode): $errMsg", 0, 290),
            'hash' => $hash,
            'qrCodeString' => $qrString,
            'xmlBase64' => $xmlGzipB64,
            'cdrBase64' => '',
        ]);
    }

    $cdr = $result->getCdrResponse();
    $cdrCode = $cdr ? (string) $cdr->getCode() : '0';
    $cdrDesc = $cdr ? (string) $cdr->getDescription() : 'Comprobante aceptado por SUNAT.';
    $cdrNotes = $cdr ? $cdr->getNotes() : [];
    $cdrZip = $result->getCdrZip() ?: '';
    $cdrB64 = $cdrZip !== '' ? base64_encode($cdrZip) : '';

    $accepted = ((int) $cdrCode) === 0;
    $statusLabel = $accepted ? 'sent_accepted' : (((int) $cdrCode) >= 4000 ? 'observed' : 'rejected');
    $noteSuffix = is_array($cdrNotes) && count($cdrNotes) > 0 ? ' [' . implode('; ', $cdrNotes) . ']' : '';
    $betaTag = $usedBetaDemoRuc ? ' [BETA 20000000001]' : '';

    respondJson([
        'ok' => true,
        'acceptedBySunat' => $accepted,
        'sunatCode' => $cdrCode,
        'pseStatus' => $statusLabel,
        'pseMessage' => mb_substr($cdrDesc . $noteSuffix . $betaTag, 0, 290),
        'hash' => $hash,
        'qrCodeString' => $qrString,
        'xmlBase64' => $xmlGzipB64,
        'cdrBase64' => $cdrB64,
    ]);
} catch (Throwable $e) {
    respondJson([
        'ok' => false,
        'acceptedBySunat' => false,
        'pseStatus' => 'observed',
        'error' => mb_substr($e->getMessage(), 0, 290),
    ]);
}
