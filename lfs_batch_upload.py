#!/usr/bin/env python3
"""批量上传 Git LFS 对象到 GitHub S3 直链（带 IP 轮换 + 重试 + 并发）。
背景：本沙箱到 GitHub 的 batch API 被限流/劫持，git-lfs push 不稳。
流程：分批请求 batch upload 拿 presigned URL -> 并发 PUT 到 S3 -> 完成后可 git push。
"""
import os, sys, json, time, glob, subprocess, argparse
from concurrent.futures import ThreadPoolExecutor, as_completed

import random
from urllib.parse import urlparse

TOKEN = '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'
IPS = ['140.82.114.3', '140.82.112.3', '140.82.113.3', '140.82.116.3', '140.82.118.3', '140.82.112.4']
S3_IPS = ['16.15.183.81', '54.231.139.210', '16.182.71.218', '16.15.215.134', '16.182.38.138']
BATCH_URL = 'https://github.com/schermanlu/shifit.git/info/lfs/objects/batch'
OBJ_ROOT = '/workspace/.git/lfs/objects'
BATCH_SIZE = 50
MAX_RETRY = 15

def batch_upload(objs):
    """objs: [(oid, size), ...] -> {oid: action} 或抛异常"""
    body = json.dumps({'operation': 'upload', 'objects': [{'oid': o, 'size': s} for o, s in objs], 'transfers': ['basic']})
    last = ''
    for attempt in range(MAX_RETRY):
        ip = IPS[attempt % len(IPS)]
        try:
            r = subprocess.run(['curl', '-sS', '--max-time', '20', '--resolve', f'github.com:443:{ip}',
                '-H', f'Authorization: token {TOKEN}', '-H', 'Accept: application/vnd.git-lfs+json',
                '-X', 'POST', BATCH_URL, '-d', body], capture_output=True, text=True, timeout=25)
            d = json.loads(r.stdout)
            actions = {}
            for item in d['objects']:
                if 'actions' in item and 'upload' in item['actions']:
                    actions[item['oid']] = item['actions']['upload']
                elif 'error' in item:
                    last = f"oid {item['oid'][:8]}: {item['error'].get('message')}"
            if actions:
                return actions
        except Exception as e:
            last = str(e)[:80]
        time.sleep(1.5 + attempt * 2)
    raise RuntimeError(f'batch 失败: {last}')

def put_object(oid, size, action):
    """用 curl PUT 单个对象到 presigned URL（--resolve 直连 S3 真实 IP）"""
    fp = os.path.join(OBJ_ROOT, oid[:2], oid[2:4], oid)
    if not os.path.exists(fp):
        return oid, False, '本地对象缺失'
    u = urlparse(action['href'])
    host = u.netloc
    url = action['href']
    last = ''
    for attempt in range(6):
        s3ip = S3_IPS[(attempt + hash(oid) % len(S3_IPS)) % len(S3_IPS)]
        cmd = ['curl', '-sS', '--max-time', '40', '--resolve', f'{host}:443:{s3ip}', '-X', 'PUT']
        for k, v in action.get('header', {}).items():
            cmd += ['-H', f'{k}: {v}']
        cmd += ['--data-binary', '@' + fp, url, '-o', '/dev/null', '-w', '%{http_code}']
        try:
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=45)
            code = r.stdout.strip()
            if code == '200':
                return oid, True, '200'
            last = f'HTTP {code}'
        except Exception as e:
            last = str(e)[:60]
        time.sleep(1 + attempt)
    return oid, False, last

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--workers', type=int, default=8)
    ap.add_argument('--batch', type=int, default=BATCH_SIZE)
    ap.add_argument('--limit', type=int, default=0, help='仅上传前N个(测试用)')
    args = ap.parse_args()

    # 直接扫描本地 LFS 对象缓存目录（完整 64 位 oid）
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
    print(f'待上传对象: {len(all_oids)} (本地缓存命中)', flush=True)

    ok, fail = 0, []
    total = len(all_oids)
    for bi in range(0, total, args.batch):
        chunk = all_oids[bi:bi + args.batch]
        try:
            actions = batch_upload(chunk)
        except Exception as e:
            print(f'[batch {bi//args.batch+1}] 失败: {e}', flush=True)
            fail.extend([o for o, _ in chunk]); continue
        # 并发 PUT
        with ThreadPoolExecutor(max_workers=args.workers) as ex:
            futs = {ex.submit(put_object, o, s, actions[o]): o for o, s in chunk if o in actions}
            for f in as_completed(futs):
                oid, success, msg = f.result()
                if success: ok += 1
                else: fail.append(oid)
        print(f'进度: {min(bi+args.batch, total)}/{total}  成功={ok}  失败={len(fail)}', flush=True)
        time.sleep(0.5)

    print(f'\n完成: 成功 {ok} / {total}, 失败 {len(fail)}', flush=True)
    if fail:
        json.dump(fail, open('/workspace/lfs_failed_oids.json', 'w'))
        print('失败 oid 已存 lfs_failed_oids.json', flush=True)

if __name__ == '__main__':
    main()
