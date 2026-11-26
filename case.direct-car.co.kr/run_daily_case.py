import json
import pathlib
import subprocess
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

CASE_DIR = pathlib.Path(__file__).resolve().parent
ROOT_DIR = CASE_DIR.parent


def run_step(cmd, cwd):
    return subprocess.run(
        cmd,
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=180,
    )


def main():
    extra_args = [a for a in sys.argv[1:] if a in ("--force",) or a.startswith("--category=")]
    gen = run_step(["node", "scripts/generate_case.mjs", *extra_args], CASE_DIR)

    result_obj = None
    for line in (gen.stdout or "").splitlines():
        if line.startswith("CASE_RESULT_JSON:"):
            try:
                result_obj = json.loads(line.split("CASE_RESULT_JSON:", 1)[1].strip())
            except Exception:
                pass

    if gen.returncode != 0 or not result_obj or result_obj.get("status") == "error":
        err = (result_obj or {}).get("message") or (gen.stderr or gen.stdout or f"exit {gen.returncode}")[-400:]
        print(json.dumps({"status": "error", "step": "generate", "message": err}, ensure_ascii=False))
        return

    if result_obj.get("status") == "already_published" and "--deploy-always" not in sys.argv:
        print(json.dumps(result_obj, ensure_ascii=False))
        return

    dep = run_step([sys.executable, "-u", "deploy.py"], CASE_DIR)
    if dep.returncode != 0:
        err = (dep.stderr or dep.stdout or f"deploy exit {dep.returncode}")[-400:]
        print(json.dumps({"status": "error", "step": "deploy", "message": err, "generated": result_obj}, ensure_ascii=False))
        return

    # Git 저장소 커밋/푸시 (실패해도 SFTP 배포는 이미 완료되었으므로 경고만 기록)
    git_note = "skipped"
    try:
        subprocess.run(["git", "add", "case.direct-car.co.kr/"], cwd=str(ROOT_DIR), check=True, capture_output=True)
        cm = subprocess.run(
            ["git", "commit", "-m", f"Auto: daily case.direct-car.co.kr post {result_obj.get('date', '')}"],
            cwd=str(ROOT_DIR),
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        if cm.returncode == 0:
            ps = subprocess.run(["git", "push", "origin", "main"], cwd=str(ROOT_DIR), capture_output=True, text=True, timeout=60)
            git_note = "pushed" if ps.returncode == 0 else f"commit_ok_push_err:{(ps.stderr or '')[:120]}"
        else:
            git_note = "no_changes"
    except Exception as e:
        git_note = f"git_err:{e}"

    result_obj["deployed"] = True
    result_obj["git"] = git_note
    print(json.dumps(result_obj, ensure_ascii=False))


if __name__ == "__main__":
    main()
