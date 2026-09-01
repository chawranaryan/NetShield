import os
import sys
import gen_excel_direct

out_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "Appium_E2E_Test_Cases_300.xlsx")
b_data = gen_excel_direct.build_appium_excel_bytes()
with open(out_path, "wb") as f:
    f.write(b_data)

print(f"🚀 SUCCESS: Appium E2E 300+ Test Cases Excel spreadsheet created at: {out_path}")
print("File size:", os.path.getsize(out_path), "bytes")
