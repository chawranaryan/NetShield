import openpyxl
import os

with open(r"c:\Users\Windows\AndroidStudioProjects\NetShield\selenium-tests\out.txt", "w") as log:
    log.write("STARTING TEST GEN...\n")
    try:
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Test Sheet"
        ws["A1"] = "Hello World"
        out = r"c:\Users\Windows\AndroidStudioProjects\NetShield\selenium-tests\Selenium_Login_Test_Cases_300.xlsx"
        wb.save(out)
        log.write(f"SAVED TO: {out}\n")
        log.write(f"EXISTS: {os.path.exists(out)}\n")
    except Exception as e:
        log.write(f"ERROR: {str(e)}\n")
