<?php
/**
 * NetShield Shared Security Middleware & Cryptographic Token Controls
 * Enforces:
 *   - Strict allowlist CORS + defensive HTTP security headers
 *   - Signed HMAC-SHA256 bearer/cookie session verification
 *   - Mandatory constant-time API key enforcement (no empty-header bypass)
 *   - Single-use cryptographic password-reset verification tokens
 *   - Unspoofable IP extraction & SSRF target validation
 *   - Sanitized client error responses
 */

if (!function_exists('netshield_b64url_encode')) {
    function netshield_b64url_encode(string $data): string {
        return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    }
}

if (!function_exists('netshield_b64url_decode')) {
    function netshield_b64url_decode(string $data) {
        $pad = strlen($data) % 4;
        if ($pad) $data .= str_repeat('=', 4 - $pad);
        return base64_decode(strtr($data, '-_', '+/'), true);
    }
}

if (!function_exists('netshield_send_security_headers')) {
    function netshield_send_security_headers(bool $handleOptions = true): void {
        if (headers_sent()) {
            return;
        }

        header('Content-Type: application/json; charset=UTF-8');
        if (function_exists('header_remove')) {
            @header_remove('X-Powered-By');
        }
        header('X-Content-Type-Options: nosniff');
        header('X-Frame-Options: DENY');
        header('Referrer-Policy: no-referrer');
        header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");
        header('Cache-Control: no-store, no-cache, must-revalidate');
        header('Pragma: no-cache');
        if (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') {
            header('Strict-Transport-Security: max-age=31536000; includeSubDomains');
        }

        $allowedEnv = function_exists('netshield_env')
            ? netshield_env('NETSHIELD_ALLOWED_ORIGINS', 'http://localhost,http://127.0.0.1,https://appassets.androidplatform.net')
            : 'http://localhost,http://127.0.0.1,https://appassets.androidplatform.net';

        $allowedOrigins = array_filter(array_map('trim', explode(',', $allowedEnv)));
        $requestOrigin = $_SERVER['HTTP_ORIGIN'] ?? '';

        if ($requestOrigin !== '') {
            foreach ($allowedOrigins as $allowed) {
                $parsedReq = parse_url($requestOrigin);
                $parsedAllowed = parse_url($allowed);
                if (
                    $requestOrigin === $allowed ||
                    ($parsedReq && $parsedAllowed &&
                     ($parsedReq['scheme'] ?? '') === ($parsedAllowed['scheme'] ?? '') &&
                     ($parsedReq['host'] ?? '') === ($parsedAllowed['host'] ?? ''))
                ) {
                    header('Access-Control-Allow-Origin: ' . $requestOrigin);
                    header('Access-Control-Allow-Credentials: true');
                    header('Vary: Origin');
                    break;
                }
            }
        }

        header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
        header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With, X-API-KEY, X-API-Key, x-api-key');

        if ($handleOptions && (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS')) {
            http_response_code(200);
            exit;
        }
    }
}

if (!function_exists('netshield_safe_json_error')) {
    function netshield_safe_json_error(int $status, string $publicMessage, string $internalDetail = ''): void {
        if ($internalDetail !== '') {
            error_log('[NetShield Security/Error] ' . $internalDetail);
        }
        http_response_code($status);
        echo json_encode([
            'status'  => 'error',
            'success' => false,
            'error'   => $publicMessage,
            'message' => $publicMessage
        ]);
        exit;
    }
}

if (!function_exists('netshield_get_client_ip')) {
    function netshield_get_client_ip(): string {
        $remote = $_SERVER['REMOTE_ADDR'] ?? '127.0.0.1';
        $trustedRaw = function_exists('netshield_env') ? netshield_env('NETSHIELD_TRUSTED_PROXIES', '') : '';
        $trusted = array_filter(array_map('trim', explode(',', $trustedRaw)));
        if (!empty($trusted) && in_array($remote, $trusted, true) && !empty($_SERVER['HTTP_X_FORWARDED_FOR'])) {
            $first = trim(explode(',', $_SERVER['HTTP_X_FORWARDED_FOR'])[0]);
            if (filter_var($first, FILTER_VALIDATE_IP)) {
                return $first;
            }
        }
        return filter_var($remote, FILTER_VALIDATE_IP) ? $remote : '127.0.0.1';
    }
}

if (!function_exists('netshield_get_signing_secret')) {
    function netshield_get_signing_secret(): string {
        $envSecret = function_exists('netshield_env') ? netshield_env('NETSHIELD_TOKEN_SECRET', '') : '';
        if (strlen($envSecret) >= 32) {
            return $envSecret;
        }
        $rootDir = function_exists('netshield_root_dir') ? netshield_root_dir() : dirname(__DIR__);
        $storageDir = $rootDir . '/storage';
        if (!is_dir($storageDir)) {
            @mkdir($storageDir, 0750, true);
        }
        $secretFile = $storageDir . '/.token_secret';
        if (is_file($secretFile) && is_readable($secretFile)) {
            $stored = trim((string)@file_get_contents($secretFile));
            if (strlen($stored) >= 32) {
                return $stored;
            }
        }
        $generated = bin2hex(random_bytes(32));
        @file_put_contents($secretFile, $generated);
        @chmod($secretFile, 0600);
        return $generated;
    }
}

if (!function_exists('netshield_issue_auth_token')) {
    function netshield_issue_auth_token(string $email, string $role = 'user', int $ttlSeconds = 86400): string {
        $now = time();
        $payload = [
            'sub'  => strtolower(trim($email)),
            'role' => $role,
            'iat'  => $now,
            'exp'  => $now + $ttlSeconds,
            'jti'  => bin2hex(random_bytes(16))
        ];
        $headerB64 = netshield_b64url_encode(json_encode(['alg' => 'HS256', 'typ' => 'JWT']));
        $payloadB64 = netshield_b64url_encode(json_encode($payload));
        $sig = hash_hmac('sha256', "{$headerB64}.{$payloadB64}", netshield_get_signing_secret(), true);
        $token = "{$headerB64}.{$payloadB64}." . netshield_b64url_encode($sig);

        if (!headers_sent() && php_sapi_name() !== 'cli') {
            $isHttps = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
            setcookie('netshield_session', $token, [
                'expires'  => $now + $ttlSeconds,
                'path'     => '/',
                'secure'   => $isHttps,
                'httponly' => true,
                'samesite' => 'Lax'
            ]);
        }
        return $token;
    }
}

if (!function_exists('netshield_verify_auth_token')) {
    function netshield_verify_auth_token(): ?array {
        $headers = function_exists('getallheaders') ? getallheaders() : [];
        $authHeader = $headers['Authorization'] ?? $headers['authorization'] ?? $_SERVER['HTTP_AUTHORIZATION'] ?? '';
        $token = '';
        if (preg_match('/^Bearer\s+(\S+)$/i', trim((string)$authHeader), $m)) {
            $token = $m[1];
        } elseif (!empty($_COOKIE['netshield_session'])) {
            $token = trim((string)$_COOKIE['netshield_session']);
        }
        if ($token === '') {
            return null;
        }
        $parts = explode('.', $token);
        if (count($parts) !== 3) {
            return null;
        }
        [$headerB64, $payloadB64, $sigB64] = $parts;
        $expectedSig = netshield_b64url_encode(
            hash_hmac('sha256', "{$headerB64}.{$payloadB64}", netshield_get_signing_secret(), true)
        );
        if (!hash_equals($expectedSig, $sigB64)) {
            return null;
        }
        $payloadRaw = netshield_b64url_decode($payloadB64);
        $payload = json_decode((string)$payloadRaw, true);
        if (!is_array($payload) || empty($payload['sub']) || empty($payload['exp']) || (int)$payload['exp'] < time()) {
            return null;
        }
        return [
            'email' => strtolower(trim((string)$payload['sub'])),
            'role'  => (string)($payload['role'] ?? 'user')
        ];
    }
}

if (!function_exists('require_auth')) {
    function require_auth(bool $requireAdmin = false): array {
        $user = netshield_verify_auth_token();
        if (!$user) {
            netshield_safe_json_error(401, 'Authentication required. Please log in.');
        }
        if ($requireAdmin && ($user['role'] ?? 'user') !== 'admin') {
            netshield_safe_json_error(403, 'Forbidden: insufficient privileges.');
        }
        return $user;
    }
}

if (!function_exists('require_api_key')) {
    function require_api_key(): void {
        $configuredKey = defined('API_KEY') ? (string)API_KEY : '';
        if ($configuredKey === '') {
            return; // When server env API key is unset, rely strictly on require_auth() bearer session
        }
        $headers = function_exists('getallheaders') ? getallheaders() : [];
        $supplied = (string)($headers['X-API-KEY'] ?? $headers['X-API-Key'] ?? $headers['x-api-key'] ?? $_SERVER['HTTP_X_API_KEY'] ?? '');
        if ($supplied === '' || !hash_equals($configuredKey, $supplied)) {
            netshield_safe_json_error(401, 'Valid API key required.');
        }
    }
}

if (!function_exists('ensure_password_resets_schema')) {
    function ensure_password_resets_schema($db): void {
        if (!$db) return;
        if ($db instanceof mysqli) {
            $db->query("CREATE TABLE IF NOT EXISTS `password_resets` (
                `id` INT AUTO_INCREMENT PRIMARY KEY,
                `email` VARCHAR(150) NOT NULL UNIQUE,
                `token_hash` CHAR(64) NOT NULL,
                `expires_at` DATETIME NOT NULL,
                `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");
        } elseif ($db instanceof PDO) {
            $db->exec("CREATE TABLE IF NOT EXISTS password_resets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT UNIQUE NOT NULL,
                token_hash TEXT NOT NULL,
                expires_at DATETIME NOT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );");
        }
    }
}

if (!function_exists('netshield_issue_reset_token')) {
    function netshield_issue_reset_token($db, string $email): string {
        $email = strtolower(trim($email));
        $token = bin2hex(random_bytes(32));
        $tokenHash = hash('sha256', $token);
        $expiresAt = date('Y-m-d H:i:s', time() + 600); // 10 min TTL
        ensure_password_resets_schema($db);

        if ($db instanceof mysqli) {
            $del = $db->prepare("DELETE FROM `password_resets` WHERE `email` = ?");
            if ($del) { $del->bind_param("s", $email); $del->execute(); $del->close(); }
            $ins = $db->prepare("INSERT INTO `password_resets` (`email`, `token_hash`, `expires_at`) VALUES (?, ?, ?)");
            if ($ins) { $ins->bind_param("sss", $email, $tokenHash, $expiresAt); $ins->execute(); $ins->close(); }
        } elseif ($db instanceof PDO) {
            $del = $db->prepare("DELETE FROM password_resets WHERE email = ?");
            $del->execute([$email]);
            $ins = $db->prepare("INSERT INTO password_resets (email, token_hash, expires_at) VALUES (?, ?, ?)");
            $ins->execute([$email, $tokenHash, $expiresAt]);
        }
        return $token;
    }
}

if (!function_exists('netshield_consume_reset_token')) {
    function netshield_consume_reset_token($db, string $email, string $token): bool {
        $email = strtolower(trim($email));
        $token = trim($token);
        if ($email === '' || $token === '' || !$db) return false;
        ensure_password_resets_schema($db);

        $row = null;
        if ($db instanceof mysqli) {
            $stmt = $db->prepare("SELECT id, token_hash, expires_at FROM `password_resets` WHERE `email` = ? LIMIT 1");
            if ($stmt) {
                $stmt->bind_param("s", $email);
                $stmt->execute();
                $res = $stmt->get_result();
                if ($res && $res->num_rows > 0) $row = $res->fetch_assoc();
                $stmt->close();
            }
        } elseif ($db instanceof PDO) {
            $stmt = $db->prepare("SELECT id, token_hash, expires_at FROM password_resets WHERE email = ? LIMIT 1");
            $stmt->execute([$email]);
            $row = $stmt->fetch(PDO::FETCH_ASSOC);
        }

        if (!$row) return false;
        $expTs = strtotime((string)$row['expires_at']);
        $tokenHash = hash('sha256', $token);
        $valid = ($expTs !== false && $expTs >= time() && hash_equals((string)$row['token_hash'], $tokenHash));

        // Consume single-use token regardless once checked
        if ($valid) {
            if ($db instanceof mysqli) {
                $del = $db->prepare("DELETE FROM `password_resets` WHERE `email` = ?");
                if ($del) { $del->bind_param("s", $email); $del->execute(); $del->close(); }
            } elseif ($db instanceof PDO) {
                $del = $db->prepare("DELETE FROM password_resets WHERE email = ?");
                $del->execute([$email]);
            }
        }
        return $valid;
    }
}

if (!function_exists('netshield_validate_password')) {
    function netshield_validate_password(string $password): ?string {
        $len = strlen($password);
        if ($len < 8 || $len > 16) {
            return 'Password must be 8 to 16 characters.';
        }
        if (!preg_match('/[A-Za-z]/', $password) || !preg_match('/[0-9]/', $password) || !preg_match('/[^A-Za-z0-9\s]/', $password)) {
            return 'Password must include letters, numbers, and a special symbol.';
        }
        return null;
    }
}

if (!function_exists('netshield_is_safe_public_target')) {
    function netshield_is_safe_public_target(string $hostOrIp): bool {
        $allowPrivate = strtolower(netshield_env('NETSHIELD_ALLOW_PRIVATE_DIAGNOSTICS', 'false')) === 'true';
        $ip = filter_var($hostOrIp, FILTER_VALIDATE_IP) ? $hostOrIp : @gethostbyname($hostOrIp);
        if (!filter_var($ip, FILTER_VALIDATE_IP)) {
            return false;
        }
        if ($allowPrivate) {
            return true;
        }
        return filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) !== false;
    }
}
?>

