#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
食Fit 菜品图片采集器（必应中国图片搜索为主源）
用途：为高频菜识别微调准备「按菜名分文件夹」的真实训练样本。

数据源：cn.bing.com/images/search（返回 murl 图片直链）
说明：图片来自公开网络搜索结果，版权归原作者所有，仅限本地研究/训练使用；
     正式商用请替换为自有版权或 CC 授权图片（可用 --source commons 走 Wikimedia）。

用法：
  python3 collect_dish_images.py --limit 3 --per-dish 8   # 试跑前3道菜
  python3 collect_dish_images.py --per-dish 12            # 全量59道
  python3 collect_dish_images.py --focus-only 10,11,35    # 指定类别索引
"""
import argparse, json, os, re, sys, time, hashlib, urllib.parse, urllib.request, io

try:
    import requests
    SESSION = requests.Session()
except ImportError:
    SESSION = None

try:
    from PIL import Image
except ImportError:
    Image = None

ROOT = os.path.dirname(os.path.abspath(__file__))
FOCUS_JSON = os.path.join(ROOT, 'model', 'highfreq-focus.json')
EN_JSON = os.path.join(ROOT, 'model', 'dish-labels-en.json')
UA_BING = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36'
UA_IMG = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36'
BAD_TITLE = re.compile(r' uncooked|原始|生肉|菜单|logo|图标|表情|emoji|卡通|动画', re.I)
# 可信美食/图片域名（搜索结果中这些域的图片多为真实菜品照）
GOOD_HOSTS = re.compile(r'(bcebos|zhimg|itc\.cn|sinaimg|nximg|alicdn|qpic|360bu|smzdm|xueshe|meishichina|xiachufang|douguo|cp liberties)', re.I)
# 已知无关图域名（设计/素材/纹身/社区头像等）
BAD_HOSTS = re.compile(r'(tattoo|shejipi|nipic|sc\.chinaso|mmbang|135editor)', re.I)


def _get(url, headers, timeout=15, retries=2):
    for i in range(retries):
        try:
            if SESSION:
                r = SESSION.get(url, headers=headers, timeout=timeout)
                r.raise_for_status()
                return r.content
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:
            if i == retries - 1:
                return None
            time.sleep(1.0 * (i + 1))
    return None


def bing_search(query, dish_name, want=30):
    """必应中国图片搜索页 -> 返回 [(turl, murl, title)]。
    精确解析 class=\"iusc\" m=\"{...}\" 的 JSON，确保 turl/murl/标题一一对应，
    并用标题含菜名关键词做相关性过滤，杜绝侧边栏/推荐位错位图。"""
    import html as htmlmod
    url = 'https://cn.bing.com/images/search?' + urllib.parse.urlencode(
        {'q': query, 'form': 'HDRSC2', 'first': '1'})
    raw = _get(url, {'User-Agent': UA_BING}, timeout=20)
    if not raw:
        return []
    page = raw.decode('utf-8', 'ignore')
    entries = re.findall(r'class="iusc"[^>]*\sm="([^"]+)"', page)
    # 相关性：标题含完整菜名，或含菜名的 2 字子串（如"土豆丝"）
    # 生成候选子串：完整名、去后缀、2字滑窗（仅保留有意义的 ≥2 字）
    kw = re.sub(r'(的做法|美食|菜品|图片|怎么做|菜谱|高清|\s)', '', dish_name)
    subs = {dish_name, kw}
    if len(kw) >= 2:
        for i in range(len(kw) - 1):
            subs.add(kw[i:i+2])
    subs.discard('')
    out, seen = [], set()
    for e in entries:
        try:
            d = json.loads(htmlmod.unescape(e))
        except Exception:
            continue
        turl, murl, title = d.get('turl', ''), d.get('murl', ''), d.get('t', '')
        if not turl or 'mm.bing.net' not in turl or turl in seen:
            continue
        seen.add(turl)
        rel = any(s and s in title for s in subs)
        out.append((turl, murl, title, rel))
    # 相关标题优先
    out.sort(key=lambda x: not x[3])
    return out[:want]


def looks_like_food(im):
    """颜色/纹理启发式：菜品图暖色高饱和、纹理丰富、背景自然；
    剔除科技蓝图、流程图、纯白截图、纯黑底卡通/贴图。"""
    small = im.convert('RGB').resize((64, 64))
    px = list(small.getdata())
    warm = cold_blue = near_white = near_gray = near_black = 0
    for r, g, b in px:
        mx, mn = max(r, g, b), min(r, g, b)
        v = mx / 255.0
        s = 0 if mx == 0 else (mx - mn) / mx
        if v < 0.13:                       # 近黑（卡通黑底/夜景）
            near_black += 1
        elif v > 0.93 and s < 0.10:        # 近白（流程图/截图底）
            near_white += 1
        elif s < 0.12 and 0.35 < v < 0.93: # 近灰（线图）
            near_gray += 1
        elif b > r * 1.15 and b > g * 1.05 and s > 0.15:
            cold_blue += 1
        elif r >= b * 0.95 and (r > g * 1.05 or g > b * 1.1) and s > 0.18:
            warm += 1
    n = len(px)
    # 只剔除最明确的非菜品：冷蓝科技图、纯黑卡通底、纯白截图
    if cold_blue / n > 0.42: return False
    if near_black / n > 0.50: return False
    if near_white / n > 0.72: return False
    # 纹理复杂度极低 = 纯色块/简单线图（保留浅色菜，阈值放宽）
    import statistics
    lum = [0.299*r + 0.587*g + 0.114*b for r, g, b in px]
    if statistics.pstdev(lum) < 18:
        return False
    return True


def download_ok(url, path):
    # 必应缩略图加 w/h 参数请求较大尺寸（默认约 300px，足够 128 输入）
    big = url + ('&' if '?' in url else '?') + 'w=400&h=400'
    raw = _get(big, {'User-Agent': UA_IMG, 'Referer': 'https://cn.bing.com/'}, timeout=12, retries=1)
    if not raw or len(raw) < 3000:
        return False
    try:
        im = Image.open(io.BytesIO(raw))
        if im.width < 120 or im.height < 120:
            return False
        im = im.convert('RGB')
        # 中心裁剪成正方形（菜品主体居中），统一 256×256
        w, h = im.size
        s = min(w, h)
        im = im.crop(((w - s)//2, (h - s)//2, (w - s)//2 + s, (h - s)//2 + s))
        im = im.resize((256, 256), Image.LANCZOS)
        im.save(path, 'JPEG', quality=85)
        return True
    except Exception:
        return False


def safe_name(name):
    return re.sub(r'[\\/:*?"<>|\s]+', '_', name).strip('_')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--limit', type=int, default=0, help='只处理前N道菜（0=全部）')
    ap.add_argument('--per-dish', type=int, default=12, help='每道菜最多下载张数')
    ap.add_argument('--queries', type=int, default=2, help='每道菜查询数(中文+英文)')
    ap.add_argument('--focus-only', type=str, default='', help='逗号分隔的类别索引')
    ap.add_argument('--out-dir', type=str, default='', help='输出目录')
    args = ap.parse_args()

    focus = json.load(open(FOCUS_JSON, encoding='utf-8'))
    en = json.load(open(EN_JSON, encoding='utf-8'))
    items = [(idx, name) for idx, name in sorted(focus.items(), key=lambda x: int(x[0]))]
    if args.focus_only:
        want = set(args.focus_only.split(','))
        items = [(i, n) for i, n in items if i in want]
    if args.limit:
        items = items[:args.limit]

    out_root = args.out_dir or os.path.join(ROOT, 'dish-images')
    os.makedirs(out_root, exist_ok=True)
    manifest = []
    total_dl = 0
    for idx, name in items:
        en_name = en.get(idx, '')
        # "的做法"是最稳的查询后缀（实测酸辣土豆丝 10/10 相关）；"美食/菜品"泛词易被污染
        queries = [name + ' 的做法', name]
        queries = queries[:args.queries]
        folder = os.path.join(out_root, f'{int(idx):03d}_{safe_name(name)}')
        os.makedirs(folder, exist_ok=True)

        seen, entries = set(), []
        for q in queries:
            for turl, murl, title, rel in bing_search(q, name, want=args.per_dish * 3):
                key = hashlib.md5(turl.encode()).hexdigest()
                if key not in seen:
                    seen.add(key)
                    entries.append((turl, murl, title, rel))
            time.sleep(0.5)

        got = 0
        used_titles = []
        # 只下载标题相关的图（宁缺毋滥），跳过被搜索污染的兜底图
        for turl, murl, title, rel in entries:
            if got >= args.per_dish:
                break
            if not rel:
                continue
            fp = os.path.join(folder, f'{got:02d}_{hashlib.md5(turl.encode()).hexdigest()[:8]}.jpg')
            if download_ok(turl, fp):
                got += 1
                total_dl += 1
                used_titles.append(title)
        manifest.append({'idx': int(idx), 'name': name, 'en': en_name,
                         'dir': os.path.basename(folder), 'downloaded': got,
                         'candidates': len(entries),
                         'titles': used_titles,
                         'urls': [e[1] for e in entries[:args.per_dish]]})
        print(f'[{idx:>3}] {name:<8} ({en_name}): {got} 张 / {len(entries)} 候选', flush=True)

    with open(os.path.join(out_root, 'manifest.json'), 'w', encoding='utf-8') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    ok = sum(1 for m in manifest if m['downloaded'] > 0)
    print(f'\n完成：{ok}/{len(manifest)} 道菜有图，共下载 {total_dl} 张')
    print(f'输出：{out_root}')


if __name__ == '__main__':
    main()
