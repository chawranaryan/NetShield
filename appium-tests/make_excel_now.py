import os
import gen_excel_direct

target_file = r"C:\Users\Windows\AndroidStudioProjects\NetShield\appium-tests\Appium_E2E_Test_Cases_300.xlsx"
data = gen_excel_direct.build_appium_excel_bytes()

with open(target_file, "wb") as f:
    f.write(data)

print("SUCCESSFULLY CREATED EXCEL FILE AT:", target_file)
print("EXISTENCE CHECK:", os.path.exists(target_file))
print("FILE SIZE:", os.path.getsize(target_file), "bytes")
