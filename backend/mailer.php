<?php
date_default_timezone_set('Asia/Kolkata');
/**
 * Real email delivery over SMTP (STARTTLS + AUTH LOGIN), no external
 * libraries required. PHP's mail() is not used here because on a typical
 * XAMPP/localhost setup there's no configured MTA, so mail() either fails
 * or silently drops the message — which is why OTPs weren't actually
 * reaching anyone's inbox before. Configure SMTP_* in config.php (or the
 * matching NETSHIELD_SMTP_* env vars) to send for real.
 *
 * This used to be the public send_email.php endpoint, which accepted an
 * arbitrary email+otp from anyone and mailed it — an open relay. It's now a
 * plain function only reachable from request_otp.php, which is the one
 * place that generates the code.
 */

class SmtpMailer {
    private string $host;
    private int $port;
    private string $user;
    private string $pass;
    private string $fromEmail;
    private string $fromName;
    /** @var resource|null */
    private $socket = null;
    public string $lastError = '';

    public function __construct(string $host, int $port, string $user, string $pass, string $fromEmail, string $fromName) {
        $this->host = $host;
        $this->port = $port;
        $this->user = trim($user);
        $this->pass = str_replace(' ', '', trim($pass));
        $this->fromEmail = trim($fromEmail);
        $this->fromName = $fromName;
    }

    public function send(string $toEmail, string $subject, string $body): bool {
        if ($this->user === '' || $this->pass === '') {
            $this->lastError = 'SMTP_USER / SMTP_PASS are not configured in config.php';
            return false;
        }

        // Try primary port (587 STARTTLS or 465 SSL), and fall back to 465 SSL if primary fails
        $portsToTry = [$this->port];
        if ($this->port !== 465) {
            $portsToTry[] = 465;
        }

        foreach ($portsToTry as $port) {
            if ($this->trySendOnPort($port, $toEmail, $subject, $body)) {
                return true;
            }
        }
        return false;
    }

    private function trySendOnPort(int $port, string $toEmail, string $subject, string $body): bool {
        try {
            $this->connectPort($port);
            $this->expect(220);

            $isSslPort = ($port === 465);

            if (!$isSslPort) {
                $this->command("EHLO {$this->clientName()}", 250);
                $this->command('STARTTLS', 220);

                $cryptoMethod = STREAM_CRYPTO_METHOD_TLS_CLIENT;
                if (defined('STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT')) {
                    $cryptoMethod |= STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT;
                }
                if (defined('STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT')) {
                    $cryptoMethod |= STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT;
                }

                if (!@stream_socket_enable_crypto($this->socket, true, $cryptoMethod)) {
                    throw new RuntimeException('Could not negotiate TLS with SMTP server');
                }
            }

            $this->command("EHLO {$this->clientName()}", 250);
            $this->command('AUTH LOGIN', 334);
            $this->command(base64_encode($this->user), 334);
            $this->command(base64_encode($this->pass), 235);

            $this->command("MAIL FROM:<{$this->fromEmail}>", 250);
            $this->command("RCPT TO:<{$toEmail}>", 250);
            $this->command('DATA', 354);

            $headers = [
                'From: ' . $this->encodeHeader($this->fromName) . " <{$this->fromEmail}>",
                "To: <{$toEmail}>",
                'Subject: ' . $this->encodeHeader($subject),
                'MIME-Version: 1.0',
                'Content-Type: text/plain; charset=UTF-8',
                'Date: ' . date('r'),
            ];
            $message = implode("\r\n", $headers) . "\r\n\r\n" . str_replace("\n.", "\n..", $body) . "\r\n.";
            $this->command($message, 250);

            $this->command('QUIT', 221);
            $this->close();
            return true;
        } catch (Throwable $e) {
            $this->lastError = $e->getMessage();
            $this->close();
            return false;
        }
    }

    private function connectPort(int $port): void {
        $errno = 0; $errstr = '';
        $context = stream_context_create([
            'ssl' => [
                'verify_peer' => true,
                'verify_peer_name' => true,
                'allow_self_signed' => false
            ]
        ]);
        $prefix = ($port === 465) ? 'ssl://' : 'tcp://';
        $this->socket = @stream_socket_client(
            "{$prefix}{$this->host}:{$port}",
            $errno, $errstr, 15,
            STREAM_CLIENT_CONNECT,
            $context
        );
        if (!$this->socket) {
            throw new RuntimeException("Could not connect to SMTP host {$this->host}:{$port} ($errstr)");
        }
        stream_set_timeout($this->socket, 15);
    }

    private function command(string $cmd, int $expectedCode): string {
        fwrite($this->socket, $cmd . "\r\n");
        return $this->expect($expectedCode);
    }

    private function expect(int $expectedCode): string {
        $response = '';
        while (($line = fgets($this->socket, 515)) !== false) {
            $response .= $line;
            // Multi-line replies use "code-" until the final "code ".
            if (preg_match('/^(\d{3})([ -])/', $line, $m)) {
                if ($m[2] === ' ') {
                    $code = (int)$m[1];
                    if ($code !== $expectedCode) {
                        throw new RuntimeException("SMTP server responded with $code, expected $expectedCode: " . trim($response));
                    }
                    return $response;
                }
            }
        }
        throw new RuntimeException('SMTP connection closed unexpectedly: ' . trim($response));
    }

    private function clientName(): string {
        return gethostname() ?: 'localhost';
    }

    private function encodeHeader(string $value): string {
        // Base64/MIME-encode header values so non-ASCII names/subjects are safe.
        return '=?UTF-8?B?' . base64_encode($value) . '?=';
    }

    private function close(): void {
        if (is_resource($this->socket)) {
            fclose($this->socket);
        }
        $this->socket = null;
    }
}

function send_otp_email(string $email, string $otp): bool {
    $to = filter_var($email, FILTER_VALIDATE_EMAIL);
    if (!$to) return false;

    $subject = 'WiShield Verification Code';
    $body = "Your WiShield verification code is: $otp\n\n" .
            'This code expires in ' . (int)(OTP_TTL_SECONDS / 60) . " minutes.\n" .
            "If you didn't request this, you can safely ignore this email.";

    $mailer = new SmtpMailer(SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_FROM_NAME);
    $sent = $mailer->send($to, $subject, $body);

    if (!$sent) {
        // Never leak SMTP internals to the client — just log server-side.
        error_log('[NetShield] OTP email to ' . $to . ' failed: ' . $mailer->lastError);
    }
    return $sent;
}

/**
 * Ensures otp_verifications table and columns exist in active database.
 */
function ensure_otp_schema($db): void {
    static $checked = false;
    if ($checked || !$db) return;
    if ($db instanceof mysqli) {
        $db->query("CREATE TABLE IF NOT EXISTS `otp_verifications` (
            `id` INT AUTO_INCREMENT PRIMARY KEY,
            `email` VARCHAR(150) NOT NULL,
            `otp_code` VARCHAR(255) NOT NULL,
            `action` VARCHAR(50) NOT NULL,
            `attempts` INT DEFAULT 0,
            `is_used` TINYINT(1) DEFAULT 0,
            `expires_at` DATETIME NOT NULL,
            `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            KEY `idx_email_action` (`email`, `action`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");

        try { @$db->query("ALTER TABLE `otp_verifications` MODIFY COLUMN `otp_code` VARCHAR(255) NOT NULL"); } catch (Throwable $e) {}
        try { @$db->query("ALTER TABLE `otp_verifications` ADD COLUMN `attempts` INT DEFAULT 0"); } catch (Throwable $e) {}
        try { @$db->query("ALTER TABLE `otp_verifications` ADD COLUMN `is_used` TINYINT(1) DEFAULT 0"); } catch (Throwable $e) {}
    } elseif ($db instanceof PDO) {
        $db->exec("CREATE TABLE IF NOT EXISTS otp_verifications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT NOT NULL,
            otp_code TEXT NOT NULL,
            action TEXT NOT NULL,
            attempts INTEGER DEFAULT 0,
            is_used INTEGER DEFAULT 0,
            expires_at DATETIME NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );");

        $cols = [];
        try {
            foreach ($db->query("PRAGMA table_info(otp_verifications)") as $c) {
                $cols[] = $c['name'];
            }
            if (!in_array('attempts', $cols, true)) {
                $db->exec("ALTER TABLE otp_verifications ADD COLUMN attempts INTEGER DEFAULT 0");
            }
            if (!in_array('is_used', $cols, true)) {
                $db->exec("ALTER TABLE otp_verifications ADD COLUMN is_used INTEGER DEFAULT 0");
            }
        } catch (Throwable $e) {}
    }
    $checked = true;
}

/**
 * Ensures users schema and required constraint/columns exist.
 */
function ensure_users_schema($db): void {
    static $checkedUsers = false;
    if ($checkedUsers || !$db) return;
    if ($db instanceof mysqli) {
        $db->query("CREATE TABLE IF NOT EXISTS `users` (
            `id` INT AUTO_INCREMENT PRIMARY KEY,
            `name` VARCHAR(100) NOT NULL,
            `username` VARCHAR(100) DEFAULT NULL,
            `email` VARCHAR(150) NOT NULL UNIQUE,
            `phone` VARCHAR(50) DEFAULT NULL,
            `dob` DATE DEFAULT NULL,
            `gender` VARCHAR(50) DEFAULT NULL,
            `country` VARCHAR(100) DEFAULT NULL,
            `password_hash` VARCHAR(255) NOT NULL,
            `last_otp_sent_at` DATETIME DEFAULT NULL,
            `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");

        $cols = [
            'username'         => 'VARCHAR(100) NULL',
            'phone'            => 'VARCHAR(50) NULL',
            'dob'              => 'VARCHAR(50) NULL',
            'gender'           => 'VARCHAR(50) NULL',
            'country'          => 'VARCHAR(100) NULL',
            'role'             => "VARCHAR(32) DEFAULT 'user'",
            'last_otp_sent_at' => 'DATETIME NULL'
        ];
        foreach ($cols as $col => $type) {
            try { @$db->query("ALTER TABLE `users` ADD COLUMN `{$col}` {$type}"); } catch (Throwable $e) {}
        }
        try { @$db->query("ALTER TABLE `users` ADD UNIQUE KEY `unique_email` (`email`)"); } catch (Throwable $e) {}
    } elseif ($db instanceof PDO) {
        $db->exec("CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );");
        try { $db->exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email);"); } catch (Throwable $e) {}
        $cols = [];
        try {
            foreach ($db->query("PRAGMA table_info(users)") as $c) {
                $cols[] = $c['name'];
            }
            $needed = [
                'username'         => 'TEXT NULL',
                'phone'            => 'TEXT NULL',
                'dob'              => 'TEXT NULL',
                'gender'           => 'TEXT NULL',
                'country'          => 'TEXT NULL',
                'role'             => "TEXT DEFAULT 'user'",
                'last_otp_sent_at' => 'DATETIME NULL'
            ];
            foreach ($needed as $col => $type) {
                if (!in_array($col, $cols, true)) {
                    $db->exec("ALTER TABLE users ADD COLUMN {$col} {$type}");
                }
            }
        } catch (Throwable $e) {}
    }
    $checkedUsers = true;
}

/**
 * Ensures pending_users schema exists and auto-prunes expired records (>30 minutes).
 */
function ensure_pending_users_schema($db): void {
    static $checkedPending = false;
    if ($checkedPending || !$db) return;
    if ($db instanceof mysqli) {
        $db->query("CREATE TABLE IF NOT EXISTS `pending_users` (
            `id` INT AUTO_INCREMENT PRIMARY KEY,
            `name` VARCHAR(100) NOT NULL,
            `username` VARCHAR(100) DEFAULT NULL,
            `email` VARCHAR(150) NOT NULL UNIQUE,
            `phone` VARCHAR(50) DEFAULT NULL,
            `dob` VARCHAR(50) DEFAULT NULL,
            `gender` VARCHAR(50) DEFAULT NULL,
            `country` VARCHAR(100) DEFAULT NULL,
            `password_hash` VARCHAR(255) NOT NULL,
            `otp_hash` VARCHAR(255) NOT NULL,
            `otp_expires_at` DATETIME NOT NULL,
            `last_otp_sent_at` DATETIME NOT NULL,
            `otp_attempts` INT DEFAULT 0,
            `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            KEY `idx_pending_email` (`email`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");

        // Auto-delete records older than 30 minutes
        try {
            @$db->query("DELETE FROM `pending_users` WHERE `created_at` < NOW() - INTERVAL 30 MINUTE");
        } catch (Throwable $e) {}
    } elseif ($db instanceof PDO) {
        $db->exec("CREATE TABLE IF NOT EXISTS pending_users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            username TEXT NULL,
            email TEXT UNIQUE NOT NULL,
            phone TEXT NULL,
            dob TEXT NULL,
            gender TEXT NULL,
            country TEXT NULL,
            password_hash TEXT NOT NULL,
            otp_hash TEXT NOT NULL,
            otp_expires_at DATETIME NOT NULL,
            last_otp_sent_at DATETIME NOT NULL,
            otp_attempts INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );");
        try { $db->exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_pending_email ON pending_users(email);"); } catch (Throwable $e) {}
        try {
            @$db->exec("DELETE FROM pending_users WHERE datetime(created_at) < datetime('now', '-30 minute')");
        } catch (Throwable $e) {}
    }
    $checkedPending = true;
}

/**
 * Ensures rate_limits schema exists and auto-prunes records older than 15 minutes.
 */
function ensure_rate_limits_schema($db): void {
    static $checkedRate = false;
    if ($checkedRate || !$db) return;
    if ($db instanceof mysqli) {
        $db->query("CREATE TABLE IF NOT EXISTS `rate_limits` (
            `id` INT AUTO_INCREMENT PRIMARY KEY,
            `rate_key` VARCHAR(100) NOT NULL,
            `action` VARCHAR(50) NOT NULL,
            `request_time` INT NOT NULL,
            KEY `idx_rate_key_action` (`rate_key`, `action`, `request_time`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");
        try {
            $cutoff = time() - 900;
            @$db->query("DELETE FROM `rate_limits` WHERE `request_time` < {$cutoff}");
        } catch (Throwable $e) {}
    } elseif ($db instanceof PDO) {
        $db->exec("CREATE TABLE IF NOT EXISTS rate_limits (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            rate_key TEXT NOT NULL,
            action TEXT NOT NULL,
            request_time INTEGER NOT NULL
        );");
        try {
            $cutoff = time() - 900;
            @$db->exec("DELETE FROM rate_limits WHERE request_time < {$cutoff}");
        } catch (Throwable $e) {}
    }
    $checkedRate = true;
}

/**
 * Enforces rate limiting per IP or email (default: 5 requests per 15 minutes).
 */
function check_rate_limit($db, string $key, string $action, int $max = 5, int $window = 900): bool {
    if (!$db) return true;
    ensure_rate_limits_schema($db);
    $now = time();
    $windowStart = $now - $window;
    $count = 0;
    if ($db instanceof mysqli) {
        $stmt = $db->prepare("SELECT COUNT(*) FROM `rate_limits` WHERE `rate_key` = ? AND `action` = ? AND `request_time` >= ?");
        if ($stmt) {
            $stmt->bind_param("ssi", $key, $action, $windowStart);
            $stmt->execute();
            $stmt->bind_result($count);
            $stmt->fetch();
            $stmt->close();
        }
    } elseif ($db instanceof PDO) {
        $stmt = $db->prepare("SELECT COUNT(*) FROM rate_limits WHERE rate_key = ? AND action = ? AND request_time >= ?");
        $stmt->execute([$key, $action, $windowStart]);
        $count = (int)$stmt->fetchColumn();
    }
    return $count < $max;
}

/**
 * Records an attempt for rate limiting.
 */
function record_rate_limit($db, string $key, string $action): void {
    if (!$db) return;
    ensure_rate_limits_schema($db);
    $now = time();
    if ($db instanceof mysqli) {
        $stmt = $db->prepare("INSERT INTO `rate_limits` (`rate_key`, `action`, `request_time`) VALUES (?, ?, ?)");
        if ($stmt) {
            $stmt->bind_param("ssi", $key, $action, $now);
            $stmt->execute();
            $stmt->close();
        }
    } elseif ($db instanceof PDO) {
        $stmt = $db->prepare("INSERT INTO rate_limits (rate_key, action, request_time) VALUES (?, ?, ?)");
        $stmt->execute([$key, $action, $now]);
    }
}

/**
 * Detects common typos in email domains (e.g. gmial.com, yahho.com) and suggests correction.
 */
function check_email_typo(string $email): ?string {
    $email = strtolower(trim($email));
    $parts = explode('@', $email, 2);
    if (count($parts) !== 2) return null;
    $domain = $parts[1];

    $typoMap = [
        'gmial.com'    => 'gmail.com',
        'gnail.com'    => 'gmail.com',
        'gmai.com'     => 'gmail.com',
        'gamil.com'    => 'gmail.com',
        'gmaill.com'   => 'gmail.com',
        'gmail.con'    => 'gmail.com',
        'gmx.con'      => 'gmx.com',
        'yahho.com'    => 'yahoo.com',
        'yaho.com'     => 'yahoo.com',
        'yahooo.com'   => 'yahoo.com',
        'yahoo.con'    => 'yahoo.com',
        'hotmial.com'  => 'hotmail.com',
        'hotmaill.com' => 'hotmail.com',
        'hotmai.com'   => 'hotmail.com',
        'hotmail.con'  => 'hotmail.com',
        'outlok.com'   => 'outlook.com',
        'outloo.com'   => 'outlook.com',
        'outllok.com'  => 'outlook.com',
        'outlook.con'  => 'outlook.com',
        'icoud.com'    => 'icloud.com',
        'iclod.com'    => 'icloud.com'
    ];

    if (isset($typoMap[$domain])) {
        return $typoMap[$domain];
    }
    return null;
}

/**
 * Checks if email domain is a known disposable or temporary email service.
 */
function is_disposable_email(string $email): bool {
    $parts = explode('@', strtolower(trim($email)), 2);
    if (count($parts) !== 2) return false;
    $domain = $parts[1];

    $disposableDomains = [
        'mailinator.com', 'tempmail.com', '10minutemail.com', 'guerrillamail.com',
        'guerrillamailblock.com', 'guerrillamail.net', 'guerrillamail.biz', 'guerrillamail.org',
        'yopmail.com', 'yopmail.net', 'trashmail.com', 'trashmail.net', 'throwawaymail.com',
        'sharklasers.com', 'maildrop.cc', 'fakeinbox.com', 'dispostable.com', 'getairmail.com',
        'temp-mail.org', 'mohmal.com', 'crazymailing.com', 'burnermail.io', 'inboxkitten.com',
        'nada.ltd', 'getnada.com', 'dropmail.me', 'mytemp.email', 'emailondeck.com',
        'tempail.com', 'disposablemail.com', 'throwawayemail.com', 'fake-box.com'
    ];

    foreach ($disposableDomains as $disposable) {
        if ($domain === $disposable || substr($domain, -(strlen($disposable) + 1)) === ('.' . $disposable)) {
            return true;
        }
    }
    return false;
}

/**
 * Checks that the email domain has valid MX or A DNS records.
 */
function check_domain_mx(string $domain): bool {
    $domain = trim(strtolower($domain));
    if (empty($domain)) return false;
    if ($domain === 'localhost' || substr($domain, -6) === '.local') {
        return true;
    }
    if (function_exists('checkdnsrr')) {
        if (@checkdnsrr($domain, 'MX')) {
            return true;
        }
        if (@checkdnsrr($domain, 'A') || @checkdnsrr($domain, 'AAAA')) {
            return true;
        }
        return false;
    }
    return true;
}

/**
 * Optional external mailbox verification (ZeroBounce, Kickbox, Abstract, etc.)
 * Configurable via EMAIL_VERIFY_API_KEY in config.php.
 */
function check_external_email_verify_api(string $email): array {
    if (!defined('EMAIL_VERIFY_API_KEY') || empty(EMAIL_VERIFY_API_KEY)) {
        return ['checked' => false, 'valid' => true];
    }

    $apiKey = EMAIL_VERIFY_API_KEY;
    $provider = defined('EMAIL_VERIFY_PROVIDER') ? strtolower(EMAIL_VERIFY_PROVIDER) : 'abstract';

    try {
        $url = '';
        if ($provider === 'abstract') {
            $url = 'https://emailvalidation.abstractapi.com/v1/?api_key=' . urlencode($apiKey) . '&email=' . urlencode($email);
        } elseif ($provider === 'zerobounce') {
            $url = 'https://api.zerobounce.net/v2/validate?api_key=' . urlencode($apiKey) . '&email=' . urlencode($email);
        } elseif ($provider === 'kickbox') {
            $url = 'https://api.kickbox.com/v2/verify?apikey=' . urlencode($apiKey) . '&email=' . urlencode($email);
        }

        if (empty($url)) {
            return ['checked' => false, 'valid' => true];
        }

        $ctx = stream_context_create([
            'http' => [
                'timeout' => 3.0,
                'ignore_errors' => true
            ]
        ]);
        $resp = @file_get_contents($url, false, $ctx);
        if (!$resp) {
            return ['checked' => false, 'valid' => true]; // Fail open on external network outage
        }
        $data = json_decode($resp, true);
        if (!$data) {
            return ['checked' => false, 'valid' => true];
        }

        if ($provider === 'abstract') {
            $deliverability = strtolower($data['deliverability'] ?? '');
            $isValid = ($deliverability === 'deliverable' || (float)($data['quality_score'] ?? 0.5) >= 0.5);
            return ['checked' => true, 'valid' => $isValid, 'deliverability' => $deliverability];
        } elseif ($provider === 'zerobounce') {
            $status = strtolower($data['status'] ?? '');
            $isValid = ($status === 'valid');
            return ['checked' => true, 'valid' => $isValid, 'status' => $status];
        } elseif ($provider === 'kickbox') {
            $result = strtolower($data['result'] ?? '');
            $isValid = ($result === 'deliverable');
            return ['checked' => true, 'valid' => $isValid, 'result' => $result];
        }
    } catch (Throwable $e) {
        error_log('[NetShield Mailbox Verify] External API check error: ' . $e->getMessage());
    }
    return ['checked' => false, 'valid' => true];
}

/**
 * Masks email address for display on OTP verification screen (e.g. a***@gmail.com).
 */
function mask_email(string $email): string {
    $parts = explode('@', trim($email), 2);
    if (count($parts) !== 2) return $email;
    $user = $parts[0];
    $domain = $parts[1];
    $firstChar = mb_substr($user, 0, 1);
    return $firstChar . '***@' . $domain;
}

/**
 * Returns active database connection ($conn or $pdo).
 */
function get_active_db() {
    global $conn;
    if (isset($conn) && $conn instanceof mysqli && !$conn->connect_error) {
        return $conn;
    }
    if (isset($GLOBALS['pdo']) && $GLOBALS['pdo'] instanceof PDO) {
        return $GLOBALS['pdo'];
    }
    return null;
}

/**
 * Generates a random 6-digit OTP, hashes it with bcrypt, saves with 5-minute expiry,
 * enforces a 2-minute cooldown between sends, invalidates prior codes, and emails the user.
 */
function generate_and_send_user_otp($db, string $email, string $action = 'login'): array {
    $email = strtolower(trim($email));
    $action = trim($action);
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
        return [
            'success'   => false,
            'http_code' => 400,
            'error'     => 'Please provide a valid email address.'
        ];
    }

    ensure_otp_schema($db);
    ensure_users_schema($db);

    // ── 1. Check 2-Minute Cooldown (120 seconds) ───────────────────────────
    $cooldownSeconds = 120;
    $lastSentTimestamp = 0;
    $nowEpoch = time();

    // Only active, UNUSED OTPs that haven't been completed should impose a cooldown
    if ($db instanceof mysqli) {
        $stmt = $db->prepare("SELECT UNIX_TIMESTAMP(created_at) FROM `otp_verifications` WHERE `email` = ? AND `action` = ? AND `is_used` = 0 AND `otp_code` != 'VERIFIED' ORDER BY `id` DESC LIMIT 1");
        if ($stmt) {
            $stmt->bind_param("ss", $email, $action);
            $stmt->execute();
            $stmt->bind_result($lastTs);
            if ($stmt->fetch() && !empty($lastTs)) {
                $lastSentTimestamp = (int)$lastTs;
            }
            $stmt->close();
        }
        // Also check users.last_otp_sent_at if set
        $uStmt = $db->prepare("SELECT UNIX_TIMESTAMP(last_otp_sent_at) FROM `users` WHERE `email` = ? AND `last_otp_sent_at` IS NOT NULL LIMIT 1");
        if ($uStmt) {
            $uStmt->bind_param("s", $email);
            $uStmt->execute();
            $uStmt->bind_result($uLastTs);
            if ($uStmt->fetch() && !empty($uLastTs)) {
                $uTs = (int)$uLastTs;
                if ($uTs > $lastSentTimestamp) $lastSentTimestamp = $uTs;
            }
            $uStmt->close();
        }
    } elseif ($db instanceof PDO) {
        $stmt = $db->prepare("SELECT created_at FROM otp_verifications WHERE email = ? AND action = ? AND is_used = 0 AND otp_code != 'VERIFIED' ORDER BY id DESC LIMIT 1");
        $stmt->execute([$email, $action]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        if ($row && !empty($row['created_at'])) {
            $lastSentTimestamp = is_numeric($row['created_at']) ? (int)$row['created_at'] : strtotime($row['created_at']);
        }
        $uStmt = $db->prepare("SELECT last_otp_sent_at FROM users WHERE email = ? AND last_otp_sent_at IS NOT NULL LIMIT 1");
        $uStmt->execute([$email]);
        $uRow = $uStmt->fetch(PDO::FETCH_ASSOC);
        if ($uRow && !empty($uRow['last_otp_sent_at'])) {
            $uTs = is_numeric($uRow['last_otp_sent_at']) ? (int)$uRow['last_otp_sent_at'] : strtotime($uRow['last_otp_sent_at']);
            if ($uTs > $lastSentTimestamp) $lastSentTimestamp = $uTs;
        }
    }

    if ($lastSentTimestamp > 0) {
        $elapsed = $nowEpoch - $lastSentTimestamp;
        // Enforce 120-second (2 minutes) cooldown strictly
        if ($elapsed >= 0 && $elapsed < $cooldownSeconds) {
            $remaining = min(120, max(1, (int)($cooldownSeconds - $elapsed)));
            return [
                'success'     => false,
                'http_code'   => 429,
                'error'       => "Please wait {$remaining} seconds before requesting another code.",
                'message'     => "Please wait {$remaining} seconds before requesting another code.",
                'retry_after' => $remaining,
                'cooldown'    => $remaining
            ];
        }
    }

    // ── 2. Invalidate ALL Previous OTPs (Only Latest is Valid) ─────────────
    if ($db instanceof mysqli) {
        $del = $db->prepare("DELETE FROM `otp_verifications` WHERE `email` = ? AND `action` = ?");
        if ($del) {
            $del->bind_param("ss", $email, $action);
            $del->execute();
            $del->close();
        }
    } elseif ($db instanceof PDO) {
        $del = $db->prepare("DELETE FROM otp_verifications WHERE email = ? AND action = ?");
        $del->execute([$email, $action]);
    }

    // ── 3. Generate Random 6-Digit OTP & Store Hashed (5 Min Expiry) ───────
    $otpCode = str_pad(strval(random_int(100000, 999999)), 6, '0', STR_PAD_LEFT);
    $otpHashed = password_hash($otpCode, PASSWORD_BCRYPT);
    $expiresAtStr = date('Y-m-d H:i:s', time() + 300); // 5 minutes TTL
    $nowStr = date('Y-m-d H:i:s');

    if ($db instanceof mysqli) {
        $ins = $db->prepare("INSERT INTO `otp_verifications` (`email`, `otp_code`, `action`, `attempts`, `is_used`, `expires_at`, `created_at`) VALUES (?, ?, ?, 0, 0, ?, ?)");
        if ($ins) {
            $ins->bind_param("sssss", $email, $otpHashed, $action, $expiresAtStr, $nowStr);
            $ins->execute();
            $ins->close();
        }
        try {
            $updUser = $db->prepare("UPDATE `users` SET `last_otp_sent_at` = ? WHERE `email` = ?");
            if ($updUser) {
                $updUser->bind_param("ss", $nowStr, $email);
                $updUser->execute();
                $updUser->close();
            }
        } catch (Throwable $e) {}
    } elseif ($db instanceof PDO) {
        $ins = $db->prepare("INSERT INTO otp_verifications (email, otp_code, action, attempts, is_used, expires_at, created_at) VALUES (?, ?, ?, 0, 0, ?, ?)");
        $ins->execute([$email, $otpHashed, $action, $expiresAtStr, $nowStr]);
        try {
            $updUser = $db->prepare("UPDATE users SET last_otp_sent_at = ? WHERE email = ?");
            $updUser->execute([$nowStr, $email]);
        } catch (Throwable $e) {}
    }

    // ── 4. Send to User's REGISTERED Email via SmtpMailer ──────────────────
    $actionName = [
        'signup'     => 'Account Registration',
        'login'      => 'Agent Login Authentication',
        'forgot_pwd' => 'Password Recovery',
        'update_pwd' => 'Password Change'
    ][$action] ?? ucfirst($action);

    $subject = "[WiShield] Security OTP Verification Code — {$otpCode}";
    $body = "Your WiShield verification code for {$actionName} is: {$otpCode}\n\n" .
            "This security code expires in 5 minutes.\n" .
            "For security reasons, this code can be used only once.\n\n" .
            "If you did not request this verification, please secure your account immediately.\n" .
            "— WiShield Cyber Defense Command";

    $mailer = new SmtpMailer(SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_FROM_NAME);
    $mailSent = $mailer->send($email, $subject, $body);

    if (!$mailSent) {
        error_log("[NetShield Auth] Mail delivery to {$email} failed: " . $mailer->lastError);
        return [
            'success'   => false,
            'http_code' => 500,
            'error'     => 'Failed to deliver OTP to email. Please check server SMTP configuration.'
        ];
    }

    return [
        'success'     => true,
        'http_code'   => 200,
        'message'     => "A 6-digit verification code has been sent to {$email}. Please check your inbox.",
        'email'       => $email,
        'cooldown'    => 120,
        'expires_in'  => 300
    ];
}

/**
 * Validates submitted OTP: enforces 5-minute expiry, max 5 attempts lockout,
 * single-use invalidation, and bcrypt verification.
 */
function verify_user_otp($db, string $email, string $inputOtp, string $action): array {
    $email = strtolower(trim($email));
    $inputOtp = trim($inputOtp);
    $action = trim($action);

    if (empty($email) || empty($inputOtp)) {
        return [
            'success'   => false,
            'http_code' => 400,
            'error'     => 'Email address and OTP code are required.'
        ];
    }

    ensure_otp_schema($db);

    $record = null;
    $nowStr = date('Y-m-d H:i:s');

    if ($db instanceof mysqli) {
        $stmt = $db->prepare("SELECT id, otp_code, attempts, is_used, expires_at FROM `otp_verifications` WHERE `email` = ? AND `action` = ? AND `is_used` = 0 AND `expires_at` > ? ORDER BY `id` DESC LIMIT 1");
        if ($stmt) {
            $stmt->bind_param("sss", $email, $action, $nowStr);
            $stmt->execute();
            $res = $stmt->get_result();
            if ($res && $res->num_rows > 0) {
                $record = $res->fetch_assoc();
            }
            $stmt->close();
        }
    } elseif ($db instanceof PDO) {
        $stmt = $db->prepare("SELECT id, otp_code, attempts, is_used, expires_at FROM otp_verifications WHERE email = ? AND action = ? AND is_used = 0 AND expires_at > ? ORDER BY id DESC LIMIT 1");
        $stmt->execute([$email, $action, $nowStr]);
        $record = $stmt->fetch(PDO::FETCH_ASSOC);
    }

    if (!$record) {
        return [
            'success'   => false,
            'http_code' => 400,
            'error'     => 'Invalid or expired OTP code. Please request a new one.'
        ];
    }

    $otpId = (int)$record['id'];
    $attempts = (int)($record['attempts'] ?? 0);

    // Limit wrong attempts to 5 max
    if ($attempts >= 5) {
        // Invalidate the OTP
        if ($db instanceof mysqli) {
            $del = $db->prepare("DELETE FROM `otp_verifications` WHERE `id` = ?");
            if ($del) { $del->bind_param("i", $otpId); $del->execute(); $del->close(); }
        } elseif ($db instanceof PDO) {
            $del = $db->prepare("DELETE FROM otp_verifications WHERE id = ?");
            $del->execute([$otpId]);
        }
        return [
            'success'   => false,
            'http_code' => 429,
            'error'     => 'Maximum verification attempts exceeded (5/5). This code has been invalidated. Please request a new OTP.'
        ];
    }

    // Strictly verify bcrypt hash (zero plaintext fallback)
    $storedCode = (string)$record['otp_code'];
    $isMatch = password_verify($inputOtp, $storedCode);

    if ($isMatch) {
        // Single-use: Mark as USED and update code to VERIFIED
        if ($db instanceof mysqli) {
            $upd = $db->prepare("UPDATE `otp_verifications` SET `is_used` = 1, `otp_code` = 'VERIFIED' WHERE `id` = ?");
            if ($upd) { $upd->bind_param("i", $otpId); $upd->execute(); $upd->close(); }
        } elseif ($db instanceof PDO) {
            $upd = $db->prepare("UPDATE otp_verifications SET is_used = 1, otp_code = 'VERIFIED' WHERE id = ?");
            $upd->execute([$otpId]);
        }

        $resOut = [
            'success'   => true,
            'http_code' => 200,
            'message'   => 'Identity verified successfully.',
            'email'     => $email
        ];
        if ($action === 'forgot_pwd' || $action === 'update_pwd') {
            $resOut['reset_token'] = netshield_issue_reset_token($db, $email);
        } else {
            $role = 'user';
            if ($db instanceof mysqli) {
                $rStmt = $db->prepare("SELECT role FROM `users` WHERE `email` = ? LIMIT 1");
                if ($rStmt) { $rStmt->bind_param("s", $email); $rStmt->execute(); $rStmt->bind_result($rVal); if ($rStmt->fetch() && $rVal) $role = $rVal; $rStmt->close(); }
            } elseif ($db instanceof PDO) {
                $rStmt = $db->prepare("SELECT role FROM users WHERE email = ? LIMIT 1");
                $rStmt->execute([$email]);
                $rRow = $rStmt->fetch(PDO::FETCH_ASSOC);
                if ($rRow && !empty($rRow['role'])) $role = $rRow['role'];
            }
            $resOut['token'] = netshield_issue_auth_token($email, $role);
        }
        return $resOut;
    } else {
        $newAttempts = $attempts + 1;
        $remaining = 5 - $newAttempts;

        if ($newAttempts >= 5) {
            if ($db instanceof mysqli) {
                $del = $db->prepare("DELETE FROM `otp_verifications` WHERE `id` = ?");
                if ($del) { $del->bind_param("i", $otpId); $del->execute(); $del->close(); }
            } elseif ($db instanceof PDO) {
                $del = $db->prepare("DELETE FROM otp_verifications WHERE id = ?");
                $del->execute([$otpId]);
            }
            return [
                'success'   => false,
                'http_code' => 400,
                'error'     => 'Invalid OTP code. Maximum attempts exceeded (5/5). This code has been invalidated. Please request a new OTP.'
            ];
        } else {
            if ($db instanceof mysqli) {
                $upd = $db->prepare("UPDATE `otp_verifications` SET `attempts` = ? WHERE `id` = ?");
                if ($upd) { $upd->bind_param("ii", $newAttempts, $otpId); $upd->execute(); $upd->close(); }
            } elseif ($db instanceof PDO) {
                $upd = $db->prepare("UPDATE otp_verifications SET attempts = ? WHERE id = ?");
                $upd->execute([$newAttempts, $otpId]);
            }
            return [
                'success'   => false,
                'http_code' => 400,
                'error'     => "Invalid OTP code. {$remaining} attempt(s) remaining."
            ];
        }
    }
}

/**
 * Shared hardened signup OTP verifier: 5-attempt lockout, 5-minute TTL,
 * strict bcrypt verification (no plaintext fallback), atomic account activation,
 * and auth token issuance.
 */
function verify_signup_otp_code($db, string $email, string $otp): array {
    $email = strtolower(trim($email));
    $otp = trim($otp);
    if ($email === '' || $otp === '') {
        return ['success' => false, 'http_code' => 400, 'error' => 'Email address and 6-digit OTP code are required.'];
    }

    ensure_users_schema($db);
    ensure_pending_users_schema($db);

    $pending = null;
    if ($db instanceof mysqli) {
        $pStmt = $db->prepare("SELECT * FROM `pending_users` WHERE `email` = ? LIMIT 1");
        if ($pStmt) {
            $pStmt->bind_param("s", $email);
            $pStmt->execute();
            $pRes = $pStmt->get_result();
            if ($pRes && $pRes->num_rows > 0) $pending = $pRes->fetch_assoc();
            $pStmt->close();
        }
    } elseif ($db instanceof PDO) {
        $pStmt = $db->prepare("SELECT * FROM pending_users WHERE email = ? LIMIT 1");
        $pStmt->execute([$email]);
        $pending = $pStmt->fetch(PDO::FETCH_ASSOC);
    }

    if (!$pending) {
        $alreadyActive = false;
        if ($db instanceof mysqli) {
            $chk = $db->prepare("SELECT id FROM `users` WHERE `email` = ? LIMIT 1");
            if ($chk) { $chk->bind_param("s", $email); $chk->execute(); $chk->store_result(); $alreadyActive = ($chk->num_rows > 0); $chk->close(); }
        } elseif ($db instanceof PDO) {
            $chk = $db->prepare("SELECT id FROM users WHERE email = ? LIMIT 1");
            $chk->execute([$email]);
            $alreadyActive = (bool)$chk->fetch();
        }
        if ($alreadyActive) {
            return ['success' => false, 'http_code' => 409, 'error' => 'This email is already verified. Please log in.'];
        }
        return ['success' => false, 'http_code' => 400, 'error' => 'No pending registration found for this email, or registration has expired. Please sign up again.'];
    }

    $attempts = (int)($pending['otp_attempts'] ?? 0);
    if ($attempts >= 5) {
        return ['success' => false, 'http_code' => 429, 'error' => 'Maximum verification attempts exceeded (5/5). Please request a new OTP code.'];
    }

    $expiresAt = is_numeric($pending['otp_expires_at']) ? (int)$pending['otp_expires_at'] : strtotime((string)$pending['otp_expires_at']);
    if ($expiresAt < time()) {
        return ['success' => false, 'http_code' => 400, 'error' => 'Verification code has expired. Please request a new code.'];
    }

    // Strict bcrypt verify only (zero plaintext fallback)
    if (!password_verify($otp, (string)$pending['otp_hash'])) {
        $newAttempts = $attempts + 1;
        $remaining = 5 - $newAttempts;
        if ($db instanceof mysqli) {
            $uStmt = $db->prepare("UPDATE `pending_users` SET `otp_attempts` = ? WHERE `email` = ?");
            if ($uStmt) { $uStmt->bind_param("is", $newAttempts, $email); $uStmt->execute(); $uStmt->close(); }
        } elseif ($db instanceof PDO) {
            $uStmt = $db->prepare("UPDATE pending_users SET otp_attempts = ? WHERE email = ?");
            $uStmt->execute([$newAttempts, $email]);
        }
        if ($newAttempts >= 5) {
            return ['success' => false, 'http_code' => 429, 'error' => 'Invalid OTP code. Maximum attempts exceeded (5/5). Please request a new OTP code.'];
        }
        return ['success' => false, 'http_code' => 400, 'error' => "Invalid OTP code. {$remaining} attempt(s) remaining."];
    }

    $nowStr = date('Y-m-d H:i:s');
    try {
        if ($db instanceof mysqli) {
            $ins = $db->prepare("INSERT INTO `users` (name, username, email, phone, dob, gender, country, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'user', ?, ?)");
            if ($ins) {
                $ins->bind_param("sssssssss", $pending['name'], $pending['username'], $pending['email'], $pending['phone'], $pending['dob'], $pending['gender'], $pending['country'], $pending['password_hash'], $nowStr);
                $ins->execute();
                $ins->close();
            }
            $del = $db->prepare("DELETE FROM `pending_users` WHERE `email` = ?");
            if ($del) { $del->bind_param("s", $email); $del->execute(); $del->close(); }
        } elseif ($db instanceof PDO) {
            $ins = $db->prepare("INSERT INTO users (name, username, email, phone, dob, gender, country, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'user', ?, ?)");
            $ins->execute([$pending['name'], $pending['username'], $pending['email'], $pending['phone'], $pending['dob'], $pending['gender'], $pending['country'], $pending['password_hash'], $nowStr]);
            $del = $db->prepare("DELETE FROM pending_users WHERE email = ?");
            $del->execute([$email]);
        }
    } catch (Throwable $e) {
        error_log('[NetShield Signup Activate Error] ' . $e->getMessage());
        return ['success' => false, 'http_code' => 500, 'error' => 'Account activation failed. Please try again.'];
    }

    $token = netshield_issue_auth_token($email, 'user');
    return [
        'status'  => 'success',
        'success' => true,
        'http_code' => 200,
        'message' => 'Email verified successfully! Account activated.',
        'email'   => $email,
        'name'    => $pending['name'],
        'token'   => $token,
        'user'    => [
            'name'     => $pending['name'],
            'username' => $pending['username'],
            'email'    => $email
        ]
    ];
}
