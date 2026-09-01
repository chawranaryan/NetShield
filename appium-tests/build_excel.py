import zipfile
import os
import sys

out_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "Appium_E2E_Test_Cases_300.xlsx")
print("Writing Excel to:", out_path)

import gen_excel_direct
gen_excel_direct.create_appium_excel()

if os.path.exists(out_path):
    print("DONE! File created with size:", os.path.getsize(out_path))
else:
    print("FAILED! File not found.")

sys.exit(0)
