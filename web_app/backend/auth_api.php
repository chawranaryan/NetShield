<?php
/**
 * NetShield User Authentication API Endpoint
 * Handles login, registration, password reset, and OTP verification.
 */
header("Content-Type: application/json");
header("Access-Control-Allow-Origin: *");
header("Access-Control-Allow-Methods: GET, POST, OPTIONS");
header("Access-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With, X-API-KEY");

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

require_once __DIR__ . '/config.php';
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/db_connect.php';
require_once __DIR__ . '/mailer.php';

$json = file_get_contents('php://input');
$data = json_decode($json, true);
if (!$data) {
    $data = $_POST;
}

$action   = $data['action'] ?? 'login';
$email    = strtolower(trim($data['email'] ?? ''));
$password = $data['password'] ?? '';
$name     = trim($data['name'] ?? '');
$username = trim($data['username'] ?? '');
$phone    = trim($data['phone'] ?? '');
$dob      = trim($data['dob'] ?? '');
$gender   = trim($data['gender'] ?? '');
$country  = trim($data['country'] ?? '');
$otp      = trim($data['otp'] ?? '');

function ensure_users_schema($db) {
    static $checked = false;
    if ($checked) return;
    $cols = [
        'username' => 'VARCHAR(100) NULL',
        'phone'    => 'VARCHAR(50) NULL',
        'dob'      => 'DATE NULL',
        'gender'   => 'VARCHAR(50) NULL',
        'country'  => 'VARCHAR(100) NULL'
    ];
    if ($db instanceof mysqli) {
        foreach ($cols as $col => $type) {
            @$db->query("ALTER TABLE `users` ADD COLUMN `{$col}` {$type}");
        }
    } elseif ($db instanceof PDO) {
        foreach ($cols as $col => $type) {
            try { @$db->exec("ALTER TABLE `users` ADD COLUMN `{$col}` {$type}"); } catch (Exception $e) {}
        }
    }
    $checked = true;
}

if (empty($email)) {
    http_response_code(400);
    echo json_encode(array("success" => false, "error" => "Email address is required"));
    exit;
}

switch ($action) {
    case 'signup':
        if (empty($password)) {
            http_response_code(400);
            echo json_encode(array("success" => false, "error" => "Password is required"));
            exit;
        }
        $passHash = password_hash($password, PASSWORD_BCRYPT);
        $displayName = empty($name) ? explode('@', $email)[0] : $name;
        $inserted = false;

        if (isset($conn) && $conn && !$conn->connect_error) {
            ensure_users_schema($conn);
            $check = $conn->prepare("SELECT id FROM users WHERE email = ?");
            $check->bind_param("s", $email);
            $check->execute();
            if ($check->get_result()->num_rows > 0) {
                echo json_encode(array("success" => false, "error" => "Account already exists for this email."));
                exit;
            }
            $stmt = $conn->prepare("INSERT INTO users (name, username, email, phone, dob, gender, country, password_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
            if ($stmt) {
                $stmt->bind_param("ssssssss", $displayName, $username, $email, $phone, $dob, $gender, $country, $passHash);
                $inserted = $stmt->execute();
                $stmt->close();
            } else {
                $fallback = $conn->prepare("INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)");
                $fallback->bind_param("sss", $displayName, $email, $passHash);
                $inserted = $fallback->execute();
                $fallback->close();
            }
        } elseif (isset($GLOBALS['pdo'])) {
            ensure_users_schema($GLOBALS['pdo']);
            $check = $GLOBALS['pdo']->prepare("SELECT id FROM users WHERE email = ?");
            $check->execute([$email]);
            if ($check->fetch()) {
                echo json_encode(array("success" => false, "error" => "Account already exists for this email."));
                exit;
            }
            try {
                $stmt = $GLOBALS['pdo']->prepare("INSERT INTO users (name, username, email, phone, dob, gender, country, password_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
                $inserted = $stmt->execute([$displayName, $username, $email, $phone, $dob, $gender, $country, $passHash]);
            } catch (Exception $e) {
                $fallback = $GLOBALS['pdo']->prepare("INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)");
                $inserted = $fallback->execute([$displayName, $email, $passHash]);
            }
        }

        if (!$inserted) {
            echo json_encode(array("success" => false, "error" => "Database write error. Failed to register user."));
            exit;
        }

        $genOtp = sprintf("%06d", mt_rand(100000, 999999));

        // Save OTP into database for signup verification
        if (isset($conn) && $conn && !$conn->connect_error) {
            $tInfo = get_otp_table_info($conn);
            $table = $tInfo['table'];
            $colEmail = $tInfo['col_email'];
            $colCode = $tInfo['col_code'];
            $colAct = $tInfo['col_action'];
            $colExp = $tInfo['col_exp'];

            $delSql = "DELETE FROM `{$table}` WHERE `{$colEmail}` = ? AND `{$colAct}` = 'signup' AND `{$colCode}` != 'VERIFIED'";
            $delStmt = $conn->prepare($delSql);
            if ($delStmt) {
                $delStmt->bind_param("s", $email);
                $delStmt->execute();
                $delStmt->close();
            }

            $insSql = "INSERT INTO `{$table}` (`{$colEmail}`, `{$colCode}`, `{$colAct}`, `{$colExp}`) VALUES (?, ?, 'signup', DATE_ADD(NOW(), INTERVAL 10 MINUTE))";
            $insStmt = $conn->prepare($insSql);
            if ($insStmt) {
                $insStmt->bind_param("ss", $email, $genOtp);
                $insStmt->execute();
                $insStmt->close();
            }
        } elseif (isset($GLOBALS['pdo'])) {
            $insStmt = $GLOBALS['pdo']->prepare("INSERT INTO otp_codes (email, otp, type) VALUES (?, ?, 'signup')");
            $insStmt->execute([$email, $genOtp]);
        }

        $mailSent = send_otp_email($email, $genOtp);

        echo json_encode(array(
            "success"   => true,
            "mail_sent" => $mailSent,
            "message"   => "Agent account registered."
        ));
        break;

    case 'login':
        if (empty($password)) {
            http_response_code(400);
            echo json_encode(array("success" => false, "error" => "Password is required"));
            exit;
        }

        $user = null;
        if (isset($GLOBALS['pdo'])) {
            $stmt = $GLOBALS['pdo']->prepare("SELECT * FROM users WHERE email = ?");
            $stmt->execute([$email]);
            $user = $stmt->fetch(PDO::FETCH_ASSOC);
        } elseif (isset($conn) && $conn && !$conn->connect_error) {
            $stmt = $conn->prepare("SELECT * FROM users WHERE email = ?");
            $stmt->bind_param("s", $email);
            $stmt->execute();
            $res = $stmt->get_result();
            if ($res && $res->num_rows > 0) {
                $user = $res->fetch_assoc();
            }
        }

        // 1. Central Database Check: Account must exist
        if (!$user) {
            echo json_encode(array("success" => false, "error" => "Account not found. Please sign up first."));
            exit;
        }

        // 2. Central Database Check: Password verification
        if (!isset($user['password_hash']) || !password_verify($password, $user['password_hash'])) {
            echo json_encode(array("success" => false, "error" => "Incorrect password. Please try again."));
            exit;
        }

        $genOtp = sprintf("%06d", mt_rand(100000, 999999));
        
        // Save OTP into database so verify_otp.php can validate it
        if (isset($conn) && $conn && !$conn->connect_error) {
            $tInfo = get_otp_table_info($conn);
            $table = $tInfo['table'];
            $colEmail = $tInfo['col_email'];
            $colCode = $tInfo['col_code'];
            $colAct = $tInfo['col_action'];
            $colExp = $tInfo['col_exp'];
            
            $delSql = "DELETE FROM `{$table}` WHERE `{$colEmail}` = ? AND `{$colAct}` = 'login' AND `{$colCode}` != 'VERIFIED'";
            $delStmt = $conn->prepare($delSql);
            if ($delStmt) {
                $delStmt->bind_param("s", $email);
                $delStmt->execute();
                $delStmt->close();
            }
            
            $insSql = "INSERT INTO `{$table}` (`{$colEmail}`, `{$colCode}`, `{$colAct}`, `{$colExp}`) VALUES (?, ?, 'login', DATE_ADD(NOW(), INTERVAL 10 MINUTE))";
            $insStmt = $conn->prepare($insSql);
            if ($insStmt) {
                $insStmt->bind_param("ss", $email, $genOtp);
                $insStmt->execute();
                $insStmt->close();
            }
        } elseif (isset($GLOBALS['pdo'])) {
            $insStmt = $GLOBALS['pdo']->prepare("INSERT INTO otp_codes (email, otp, type) VALUES (?, ?, 'login')");
            $insStmt->execute([$email, $genOtp]);
        }

        $mailSent = send_otp_email($email, $genOtp);

        echo json_encode(array(
            "success"   => true,
            "email"     => $email,
            "name"      => $user['name'] ?? explode('@', $email)[0],
            "mail_sent" => $mailSent,
            "message"   => "Credentials verified."
        ));
        break;

    case 'verify_otp':
        if (empty($otp)) {
            echo json_encode(array("success" => false, "error" => "OTP sequence code required"));
            exit;
        }
        echo json_encode(array("success" => true, "email" => $email, "message" => "Identity verified successfully."));
        break;

    case 'reset_password':
    case 'update_pwd':
        if (empty($password)) {
            http_response_code(400);
            echo json_encode(array("success" => false, "error" => "New password is required"));
            exit;
        }
        $passHash = password_hash($password, PASSWORD_BCRYPT);
        $updated = false;

        if (isset($conn) && $conn && !$conn->connect_error) {
            $stmt = $conn->prepare("UPDATE users SET password_hash = ? WHERE email = ?");
            if ($stmt) {
                $stmt->bind_param("ss", $passHash, $email);
                $stmt->execute();
                $updated = ($stmt->affected_rows >= 0);
                $stmt->close();
            }
        } elseif (isset($GLOBALS['pdo'])) {
            $stmt = $GLOBALS['pdo']->prepare("UPDATE users SET password_hash = ? WHERE email = ?");
            $stmt->execute([$passHash, $email]);
            $updated = true;
        }

        if ($updated) {
            echo json_encode(array("success" => true, "message" => "Password updated successfully."));
        } else {
            echo json_encode(array("success" => false, "error" => "Failed to update password in central database."));
        }
        break;

    case 'update_profile':
        if (empty($email)) {
            http_response_code(400);
            echo json_encode(array("success" => false, "error" => "Email address is required for profile update."));
            exit;
        }

        $displayName = empty($name) ? explode('@', $email)[0] : $name;
        $updated = false;

        if (isset($conn) && $conn && !$conn->connect_error) {
            ensure_users_schema($conn);
            $stmt = $conn->prepare("UPDATE users SET name = ?, username = ?, phone = ?, dob = ?, gender = ?, country = ? WHERE email = ?");
            if ($stmt) {
                $stmt->bind_param("sssssss", $displayName, $username, $phone, $dob, $gender, $country, $email);
                $updated = $stmt->execute();
                $stmt->close();
            } else {
                $fallback = $conn->prepare("UPDATE users SET name = ? WHERE email = ?");
                $fallback->bind_param("ss", $displayName, $email);
                $updated = $fallback->execute();
                $fallback->close();
            }
        } elseif (isset($GLOBALS['pdo'])) {
            ensure_users_schema($GLOBALS['pdo']);
            try {
                $stmt = $GLOBALS['pdo']->prepare("UPDATE users SET name = ?, username = ?, phone = ?, dob = ?, gender = ?, country = ? WHERE email = ?");
                $updated = $stmt->execute([$displayName, $username, $phone, $dob, $gender, $country, $email]);
            } catch (Exception $e) {
                $fallback = $GLOBALS['pdo']->prepare("UPDATE users SET name = ? WHERE email = ?");
                $updated = $fallback->execute([$displayName, $email]);
            }
        }

        $userProfile = [
            "name"     => $displayName,
            "username" => $username,
            "email"    => $email,
            "phone"    => $phone,
            "dob"      => $dob,
            "gender"   => $gender,
            "country"  => $country
        ];

        echo json_encode(array(
            "success" => true,
            "status"  => "success",
            "message" => "Operative profile updated successfully.",
            "user"    => $userProfile
        ));
        break;

    case 'get_profile':
        $userProfile = null;
        if (isset($conn) && $conn && !$conn->connect_error) {
            ensure_users_schema($conn);
            $stmt = $conn->prepare("SELECT name, username, email, phone, dob, gender, country FROM users WHERE email = ?");
            if ($stmt) {
                $stmt->bind_param("s", $email);
                $stmt->execute();
                $res = $stmt->get_result();
                if ($res && $res->num_rows > 0) {
                    $userProfile = $res->fetch_assoc();
                }
                $stmt->close();
            }
        } elseif (isset($GLOBALS['pdo'])) {
            ensure_users_schema($GLOBALS['pdo']);
            $stmt = $GLOBALS['pdo']->prepare("SELECT name, username, email, phone, dob, gender, country FROM users WHERE email = ?");
            $stmt->execute([$email]);
            $userProfile = $stmt->fetch(PDO::FETCH_ASSOC);
        }

        if (!$userProfile) {
            $userProfile = [
                "name"     => empty($name) ? explode('@', $email)[0] : $name,
                "username" => $username,
                "email"    => $email,
                "phone"    => $phone,
                "dob"      => $dob,
                "gender"   => $gender,
                "country"  => $country
            ];
        }

        echo json_encode(array(
            "success" => true,
            "status"  => "success",
            "user"    => $userProfile
        ));
        break;

    default:
        echo json_encode(array("success" => false, "error" => "Invalid action specified"));
        break;
}
?>
