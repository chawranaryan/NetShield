<?php
/**
 * NetShield Secure Mailer
 * FIXED: Insecure TLS (F-011)
 */
require_once __DIR__ . '/db.php';

class SmtpMailer {
    private string $host;
    private int $port;
    private string $user;
    private string $pass;
    private string $fromEmail;
    private string $fromName;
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
            $this->lastError = 'SMTP credentials not configured';
            return false;
        }

        try {
            // --- SECURITY FIX F-011: ENABLE PEER VERIFICATION ---
            $context = stream_context_create([
                'ssl' => [
                    'verify_peer' => true,
                    'verify_peer_name' => true,
                    'allow_self_signed' => false,
                    'security_level' => 2
                ]
            ]);

            $this->socket = @stream_socket_client("tcp://{$this->host}:{$this->port}", $errno, $errstr, 10, STREAM_CLIENT_CONNECT, $context);
            if (!$this->socket) throw new RuntimeException("SMTP Connection failed: $errstr");

            $this->expect(220);
            $this->command("EHLO localhost", 250);
            $this->command('STARTTLS', 220);

            // Negotiate encryption
            if (!@stream_socket_enable_crypto($this->socket, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)) {
                throw new RuntimeException('Secure TLS negotiation failed');
            }

            $this->command("EHLO localhost", 250);
            $this->command('AUTH LOGIN', 334);
            $this->command(base64_encode($this->user), 334);
            $this->command(base64_encode($this->pass), 235);

            $this->command("MAIL FROM:<{$this->fromEmail}>", 250);
            $this->command("RCPT TO:<{$toEmail}>", 250);
            $this->command('DATA', 354);

            $headers = [
                'From: ' . $this->fromName . " <{$this->fromEmail}>",
                "To: <{$toEmail}>",
                'Subject: ' . $subject,
                'Date: ' . date('r'),
                'Content-Type: text/plain; charset=UTF-8',
            ];
            $message = implode("\r\n", $headers) . "\r\n\r\n" . $body . "\r\n.";
            $this->command($message, 250);
            $this->command('QUIT', 221);
            $this->close();
            return true;
        } catch (Exception $e) {
            $this->lastError = $e->getMessage();
            $this->close();
            error_log("SMTP SECURE FAILURE: " . $this->lastError);
            return false;
        }
    }

    private function command(string $cmd, int $expectedCode): string {
        fwrite($this->socket, $cmd . "\r\n");
        return $this->expect($expectedCode);
    }

    private function expect(int $expectedCode): string {
        $response = fgets($this->socket, 515);
        if (intval(substr($response, 0, 3)) !== $expectedCode) {
            throw new RuntimeException("SMTP Error: " . trim($response));
        }
        return $response;
    }

    private function close(): void {
        if (is_resource($this->socket)) fclose($this->socket);
    }
}

function send_otp_email(string $email, string $otp): bool {
    $subject = 'WiShield Security Verification';
    $body = "Your WiShield identity verification code is: $otp\nThis code expires in 10 minutes.";
    $mailer = new SmtpMailer(SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_FROM_NAME);
    return $mailer->send($email, $subject, $body);
}
?>