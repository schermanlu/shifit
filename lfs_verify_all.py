#!/usr/bin/env python3
"""对已 PUT 到 S3 的 LFS 对象补做 verify 登记（GitHub LFS 必需步骤）。
流程：batch(upload) -> verify POST。PUT 已由 lfs_batch_upload.py 完成。
"""
import os, json, time, subprocess, argparse
from concurrent.futures import ThreadPoolExecutor, as_completed

TOKEN = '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'
BATCH_URL = 'https://github.com/schermanlu/shifit.git/info/lfs/objects/batch'
OBJ_ROOT = '/workspace/.git/lfs/objects'
BATCH_SIZE = 50
MAX_RETRY = 15

def batch_upload(objs):
    body = json.dumps({'operation': 'upload', 'objects': [{'oid': o, 'size': s} for o, s in objs], 'transfers': ['basic']})
    last = ''
    for attempt in range(MAX_RETRY):
        r = subprocess.run(['curl', '-sS', '--max-time', '20', '-H', f'Authorization: token {TOKEN}',
            '-H', 'Accept: application/vnd.git-lfs+json', '-X', 'POST', BATCH_URL, '-d', body],
            capture_output=True, text=True, timeout=25)
        try:
            d = json.loads(r.stdout)
            actions = {}
            for item in d['objects']:
                if 'actions' in item and 'verify' in item['actions']:
                    actions[item['oid']] = item['actions']['verify']
                elif 'error' in item:
                    last = item['error'].get('message', '')
            if actions:
                return actions
        except Exception as e:
            last = str(e)[:60]
        time.sleep(1 + attempt * 2)
    raise RuntimeError(f'batch fail: {last}')

def do_verify(oid, size, verify):
    vbody = json.dumps({'oid': oid, 'size': size, 'status': 'ok'})
    for attempt in range(5):
        cmd = ['curl', '-sS', '--max-time', '20', '-X', 'POST', '-H', 'Accept: application/vnd.git-lfs+json']
        for k, v in verify.get('header', {}).items():
            cmd += ['-H', f'{k}: {v}']
        cmd += [verify['href'], '-d', vbody, '-o', '/dev/null', '-w', '%{http_code}']
        try:
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=25)
            if r.stdout.strip() == '200':
                return oid, True, '200'
        except Exception:
            pass
        time.sleep(1 + attempt)
    return oid, False, r.stdout.strip() if 'r' in dir() else 'err'

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--workers', type=int, default=6)
    ap.add_argument('--batch', type=int, default=50)
    ap.add_argument('--limit', type=int, default=0)
    args = ap.parse_args()

    all_oids = []
    for d1 in os.listdir(OBJ_ROOT):
        p1 = os.path.join(OBJ_ROOT, d1)
        if not os.path.isdir(p1): continue
        for d2 in os.listdir(p1):
            p2 = os.path.join(p1, d2)
            if not os.path.isdir(p2): continue
            for oid in os.listdir(p2):
                fp = os.path.join(p2, oid)
                if os.path.isfile(fp) and len(oid) == 64:
                    all_oids.append((oid, os.path.getsize(fp)))
    if args.limit:
        all_oids = all_oids[:args.limit]
    print(f'待verify对象: {len(all_oids)}', flush=True)

    ok, fail = 0, []
    total = len(all_oids)
    for bi in range(0, total, args.batch):
        chunk = all_oids[bi:bi + args.batch]
        try:
            actions = batch_upload(chunk)
        except Exception as e:
            print(f'[batch {bi//args.batch+1}] {e}', flush=True)
            fail.extend([o for o, _ in chunk]); continue
        with ThreadPoolExecutor(max_workers=args.workers) as ex:
            futs = {ex.submit(do_verify, o, s, actions[o]): o for o, s in chunk if o in actions}
            for f in as_completed(futs):
                oid, success, msg = f.result()
                if success: ok += 1
                else: fail.append(oid)
        print(f'进度: {min(bi+args.batch, total)}/{total}  成功={ok}  失败={len(fail)}', flush=True)
        time.sleep(0.3)

    print(f'\n完成: verify成功 {ok} / {total}, 失败 {len(fail)}', flush=True)
    if fail:
        json.dump(fail, open('/workspace/lfs_verify_failed.json', 'w'))

if __name__ == '__main__':
    main()
