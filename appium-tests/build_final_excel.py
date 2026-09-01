import os
import sys
import gen_excel_direct

target = r"C:\Users\Windows\AndroidStudioProjects\NetShield\appium-tests\Appium_E2E_Test_Cases_300.xlsx"
gen_excel_direct.create_appium_excel()

if os.path.exists(target):
    print("SUCCESS: CREATED", target, "SIZE:", os.path.getsize(target))
