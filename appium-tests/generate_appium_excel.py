import zipfile
import os

def generate_excel():
    out_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), "Appium_E2E_Test_Cases_300.xlsx")
    print(f"🚀 Generating 300+ Appium E2E Test Cases Excel matrix at: {out_file}")

    import gen_excel_direct
    gen_excel_direct.create_appium_excel()

    if os.path.exists(out_file):
        print(f"✅ Excel workbook generated successfully at: {out_file}")
        print("Size:", os.path.getsize(out_file), "bytes")

if __name__ == "__main__":
    generate_excel()
