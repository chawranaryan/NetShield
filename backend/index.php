<?php
require_once __DIR__ . '/config.php';
netshield_send_security_headers();

echo json_encode([
    "status" => "online",
    "service" => "NetShield Security API Gateway",
    "timestamp" => date('Y-m-d H:i:s')
]);
?>
