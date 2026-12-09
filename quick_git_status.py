import subprocess

log = []
def run(cmd):
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, cwd=r"c:\Users\Windows\AndroidStudioProjects\NetShield", timeout=5)
        log.append(f"CMD: {' '.join(cmd)}\nSTDOUT:\n{r.stdout}\nSTDERR:\n{r.stderr}\n")
    except Exception as e:
        log.append(f"CMD: {' '.join(cmd)}\nERROR: {str(e)}\n")

run(["git", "status", "-s"])
run(["git", "log", "-n", "3", "--oneline"])

with open(r"c:\Users\Windows\AndroidStudioProjects\NetShield\git_quick.txt", "w", encoding="utf-8") as f:
    f.write("\n".join(log))

print("QUICK_DONE")
