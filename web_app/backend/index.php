<?php
header("Content-Type: application/json; charset=UTF-8");
header("Access-Control-Allow-Origin: *");
echo json_encode([
    "status" => "online",
    "service" => "NetShield Security API Gateway",
    "timestamp" => date('Y-m-d H:i:s')
]);
?>
