import os

for f in ["run_git_check.py", "do_commit.py", "quick_git_status.py", "git_diag.txt", "git_quick.txt", "commit_output.txt"]:
    p = os.path.join(r"c:\Users\Windows\AndroidStudioProjects\NetShield", f)
    if os.path.exists(p):
        try:
            os.remove(p)
        except:
            pass

print("CLEANUP_DONE")
