import os

src = r"C:\Users\Windows\AppData\Local\Packages\5319275A.WhatsAppDesktop_cv1g1gvanyjgm\LocalState\sessions\8CD9881709EF8F9B61E776EC3BF061228990D80B\transfers\2026-32\brainscan_api\brainscan_api\phpmailer"
dst = r"c:\Users\Windows\AndroidStudioProjects\NetShield\backend\phpmailer"

for fname in ["PHPMailer.php", "SMTP.php"]:
    try:
        s_path = os.path.join(src, fname)
        d_path = os.path.join(dst, fname)
        with open(s_path, 'rb') as f1:
            content = f1.read()
        with open(d_path, 'wb') as f2:
            f2.write(content)
        print("Success", fname, len(content))
    except Exception as e:
        print("Error", fname, str(e))
