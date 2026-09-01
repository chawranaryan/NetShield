import zipfile
import os

dest_path = r"C:\Users\Windows\AndroidStudioProjects\NetShield\appium-tests\Appium_E2E_Test_Cases_300.xlsx"

import gen_excel_direct

# Copy zip file if generated or generate directly
if not os.path.exists(dest_path):
    gen_excel_direct.create_appium_excel()

print("File generated successfully:", os.path.exists(dest_path))
