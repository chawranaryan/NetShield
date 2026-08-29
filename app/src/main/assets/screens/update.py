import glob, os

files = glob.glob(os.path.join(os.path.dirname(__file__), "*.html"))
for f in files:
    with open(f, "r", encoding="utf-8") as file:
        content = file.read()
    if "<title>NetShield" in content:
        content = content.replace("<title>NetShield", "<title>WiShield")
        with open(f, "w", encoding="utf-8") as file:
            file.write(content)
        print("Updated", os.path.basename(f))
