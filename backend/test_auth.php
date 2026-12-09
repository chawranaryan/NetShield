<?php
require_once __DIR__ . '/mailer.php';

$combos = [
    ['user' => 'chawranaryannimmala891@gmail.com', 'pass' => 'kfsj mitg qxdw qziv'],
    ['user' => 'chawranaryannimmala891@gmail.com', 'pass' => 'egmn wuem sqbq pcpr'],
    ['user' => 'chawranaryannimmala@gmail.com', 'pass' => 'kfsj mitg qxdw qziv'],
    ['user' => 'chawranaryannimmala@gmail.com', 'pass' => 'egmn wuem sqbq pcpr'],
];

foreach ($combos as $c) {
    $m = new SmtpMailer('smtp.gmail.com', 587, $c['user'], $c['pass'], $c['user'], 'NetShield');
    $ok = $m->send($c['user'], 'Test OTP Delivery', 'This is a test email.');
    if ($ok) {
        echo "MATCH_SUCCESS: User=" . $c['user'] . " Pass=" . $c['pass'] . "\n";
        exit;
    } else {
        echo "FAILED: User=" . $c['user'] . " Error=" . $m->lastError . "\n";
    }
}
?>
