#!/usr/bin/env python3
"""
Finds free photographs of the city's important buildings on Wikimedia Commons, to match how they look
(their materials, colours, windows, roofs), and keeps what each photo's licence asks for.

    python3 scripts/landmarks.py                 # search, print candidates
    python3 scripts/landmarks.py --get           # and download the best of each to .cache/landmarks/

Only Commons files under a free licence are taken (CC0, public domain, CC BY, CC BY-SA); the author and licence
of each go to public/data/landmark-credits.json, because CC BY and CC BY-SA ask to be credited.
"""
import json, os, re, sys, time, urllib.parse, urllib.request

HERE = os.path.dirname(__file__)
CACHE = os.path.join(HERE, '..', '.cache', 'landmarks')
API = 'https://commons.wikimedia.org/w/api.php'
UA = 'open-city-research/0.1 (non-commercial project; reads public Commons metadata)'

LANDMARKS = {
    'amway-grand': 'Amway Grand Plaza Hotel Grand Rapids',
    'jw-marriott': 'JW Marriott Grand Rapids',
    'plaza-towers': 'Plaza Towers Grand Rapids',
    'kent-courthouse': 'Kent County Courthouse Grand Rapids',
    'van-andel-arena': 'Van Andel Arena',
    'art-museum': 'Grand Rapids Art Museum',
    'devos-place': 'DeVos Place Convention Center',
    'trust-building': 'Trust Building Grand Rapids',
    'secchia-center': 'Secchia Center Grand Rapids',
    'van-andel-institute': 'Van Andel Institute Grand Rapids',
    'public-library': 'Grand Rapids Public Library',
    'calder-plaza': 'Calder Plaza Grand Rapids',
}
# The photograph of each that shows the building best (a whole exterior, in daylight), where one has been looked at.
PREFER = {
    'amway-grand': ['Grand Rapid Skyline from Pearl St - panoramio.jpg'],
    'jw-marriott': ['JW Marriott - Grand Rapids.jpg'],
    'kent-courthouse': ['Kent County, Michigan Courthouse.jpg'],
    'van-andel-arena': ['Van Andel Arena 2021.jpg'],
    'art-museum': ['Grand Rapids Art Museum.jpg'],
    'devos-place': ['DeVos Place.jpg'],
    'trust-building': ['MichiganTrustCompanyBuildingGrandRapidsMI.jpg'],
    'secchia-center': ['Secchia Center, 2018-09-09.jpg'],
    'public-library': ['Ryerson Building, Grand Rapids Public Library.jpg'],
}
FREE = re.compile(r'^(CC0|Public domain|PD|CC BY(-SA)?[ -]\d|CC-BY|Attribution)', re.I)


def call(**params):
    url = API + '?' + urllib.parse.urlencode({'format': 'json', **params})
    for k in range(6):
        try:
            return json.loads(urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=60).read())
        except Exception as e:
            if k == 5:
                raise
            time.sleep(12 * (k + 1) if '429' in str(e) else 3 + 3 * k)


def candidates(query, limit=14):
    found = call(action='query', list='search', srsearch=query, srnamespace=6, srlimit=limit)['query']['search']
    titles = [f['title'] for f in found]
    if not titles:
        return []
    info = call(action='query', titles='|'.join(titles), prop='imageinfo', iiprop='url|size|mime|extmetadata', iiurlwidth=1000, iiextmetadatafilter='LicenseShortName|Artist|ImageDescription|DateTimeOriginal|AttributionRequired')
    out = []
    for page in info['query']['pages'].values():
        ii = (page.get('imageinfo') or [None])[0]
        if not ii or not ii['mime'].startswith('image/jpeg'):
            continue
        meta = {k: re.sub(r'<[^>]+>', '', v.get('value', '')).strip() for k, v in ii.get('extmetadata', {}).items()}
        lic = meta.get('LicenseShortName', '')
        if not FREE.match(lic):
            continue
        out.append({'title': page['title'], 'url': ii['thumburl'], 'page': ii['descriptionurl'], 'w': ii['width'], 'h': ii['height'], 'license': lic, 'author': meta.get('Artist', ''), 'about': meta.get('ImageDescription', '')[:140]})
    return out


def main():
    get = '--get' in sys.argv
    credits = {}
    for slug, query in LANDMARKS.items():
        try:
            c = candidates(query)
        except Exception as e:
            print(slug, 'failed', e)
            continue
        print(f'\n{slug}: {len(c)} free photos')
        # The widest first: a photograph of the whole building, not a detail.
        c.sort(key=lambda f: (not any(f['title'].endswith(p) for p in PREFER.get(slug, [])), -(f['w'] * f['h'])))
        for f in c[:6]:
            print(f"  {f['w']}x{f['h']} {f['license']:<12} {f['title']}  | {f['about'][:80]}")
        if get:
            os.makedirs(CACHE, exist_ok=True)
            credits[slug] = []
            for n, f in enumerate(c[:4]):
                path = os.path.join(CACHE, f'{slug}-{n}.jpg')
                if not os.path.exists(path):
                    for k in range(5):
                        try:
                            open(path, 'wb').write(urllib.request.urlopen(urllib.request.Request(f['url'], headers={'User-Agent': UA}), timeout=60).read())
                            break
                        except Exception as e:
                            print('  download failed, retrying:', f['title'], e)
                            time.sleep(15 * (k + 1))
                    else:
                        continue
                    time.sleep(2)
                credits[slug].append({'file': os.path.basename(path), **{k: f[k] for k in ('title', 'page', 'license', 'author')}})
        if get:
            json.dump(credits, open(os.path.join(HERE, '..', 'public', 'data', 'landmark-credits.json'), 'w'), indent=1)
        time.sleep(4)


if __name__ == '__main__':
    main()
