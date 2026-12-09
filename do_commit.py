import subprocess

log = []
def run(cmd):
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, cwd=r"c:\Users\Windows\AndroidStudioProjects\NetShield", timeout=10)
        log.append(f"CMD: {' '.join(cmd)}\nSTDOUT:\n{r.stdout}\nSTDERR:\n{r.stderr}\nCODE: {r.returncode}\n")
    except Exception as e:
        log.append(f"CMD: {' '.join(cmd)}\nERROR: {str(e)}\n")

run(["git", "add", ".github/workflows/e2e.yml", ".github/workflows/security-review.yml"])
run(["git", "commit", "-m", "ci: add e2e.yml visual DAG workflow and update security-review.yml"])
run(["git", "status"])
run(["git", "remote", "-v"])
run(["git", "branch", "-a"])

with open(r"c:\Users\Windows\AndroidStudioProjects\NetShield\commit_output.txt", "w", encoding="utf-8") as f:
    f.write("\n".join(log))

print("COMMIT_SCRIPT_FINISHED")
