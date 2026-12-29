"""
loan.direct-car.co.kr - Hostinger SFTP 배포 스크립트
"""
import os
import sys
import time
import posixpath
from pathlib import Path
import paramiko

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

LOCAL_DIR = Path(__file__).resolve().parent
PARENT_ENV = LOCAL_DIR.parent / ".env"

HOSTINGER_DIRECT_IP = "145.79.25.99"
HOSTINGER_FTP_HOST = "ftp.direct-car.co.kr"


def load_env(path: Path) -> dict:
    env = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip().strip("'\"")
    return env


def ensure_dir(sftp, remote_dir: str):
    parts = remote_dir.strip("/").split("/")
    cur = "/" if remote_dir.startswith("/") else ""
    for part in parts:
        cur = posixpath.join(cur, part)
        try:
            sftp.stat(cur)
        except IOError:
            sftp.mkdir(cur)


def upload_tree(sftp, local_base: Path, remote_base: str):
    for root, _, files in os.walk(local_base):
        root_path = Path(root)
        rel_dir = root_path.relative_to(LOCAL_DIR)
        rel_str = rel_dir.as_posix()
        if rel_str.startswith("scripts") or rel_str.startswith("__pycache__"):
            continue
        remote_dir = remote_base if rel_str == "." else posixpath.join(remote_base, rel_str)
        ensure_dir(sftp, remote_dir)
        for fname in files:
            if fname in {"deploy.py"} or fname.endswith(".pyc") or fname.endswith(".env"):
                continue
            local_file = root_path / fname
            remote_file = posixpath.join(remote_dir, fname)
            sftp.put(str(local_file), remote_file)
            sftp.chmod(remote_file, 0o644)
            print(f"Uploaded: {local_file.relative_to(LOCAL_DIR).as_posix()} -> {remote_file}")


def connect_sftp(hosts, port: int, username: str, password: str):
    last_err = None
    for attempt in range(1, 4):
        for host in hosts:
            client = paramiko.SSHClient()
            client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
            try:
                print(f"Connecting to {host}:{port} as {username} (attempt {attempt})...")
                client.connect(
                    host,
                    port=port,
                    username=username,
                    password=password,
                    timeout=30,
                    banner_timeout=30,
                    auth_timeout=30,
                    look_for_keys=False,
                    allow_agent=False,
                )
                return client, client.open_sftp()
            except Exception as e:
                last_err = e
                print(f"  Connection failed for {host}: {e}")
                try:
                    client.close()
                except Exception:
                    pass
        if attempt < 3:
            wait = attempt * 10
            print(f"Retrying SFTP connection in {wait}s...")
            time.sleep(wait)
    raise last_err


def main():
    env = load_env(PARENT_ENV)
    host = (env.get("FTP_SERVER") or os.environ.get("FTP_SERVER") or HOSTINGER_DIRECT_IP).strip()
    port = int(env.get("FTP_PORT") or os.environ.get("FTP_PORT") or 65002)
    user = (env.get("FTP_USERNAME") or os.environ.get("FTP_USERNAME") or "u687833262").strip()
    password = env.get("FTP_PASSWORD") or os.environ.get("FTP_PASSWORD")
    if not password:
        raise RuntimeError("FTP_PASSWORD not found in .env or environment")

    remote_root = os.environ.get("LOAN_REMOTE_DIR") or "/home/u687833262/domains/direct-car.co.kr/public_html/loan"

    candidates = []
    for h in (host, HOSTINGER_DIRECT_IP, HOSTINGER_FTP_HOST):
        if h and h not in candidates:
            candidates.append(h)

    client, sftp = connect_sftp(candidates, port, user, password)
    try:
        ensure_dir(sftp, remote_root)
        try:
            if "default.php" in sftp.listdir(remote_root):
                sftp.remove(posixpath.join(remote_root, "default.php"))
                print("Removed default.php placeholder")
        except Exception:
            pass

        upload_tree(sftp, LOCAL_DIR, remote_root)
        print("Deploy complete!")
    finally:
        sftp.close()
        client.close()


if __name__ == "__main__":
    main()
