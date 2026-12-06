# 10,000 notes of about 2 KB in 20 folders x 5 subfolders x 100 notes.
import os, sys
root = sys.argv[1]
body = ("Lorem ipsum dolor sit amet, a [[Link]] and a #tag. " * 40) + "\n"
for a in range(20):
    for b in range(5):
        d = os.path.join(root, f"Folder {a:02d}", f"Sub {b}")
        os.makedirs(d, exist_ok=True)
        for n in range(100):
            with open(os.path.join(d, f"Note {a:02d}-{b}-{n:03d}.md"), "w") as f:
                f.write(f"---\ncreated: 2026-01-01\ntags:\n  - bench\n---\n\n# Note {n}\n\n{body}")
