<?php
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
                'verify_peer' => false,
                'verify_peer_name' => false,
                'allow_self_signed' => true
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
