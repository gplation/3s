# 3S 기록실 QR 안내문(A4 한 장에 2부) HTML 을 만든다.
#   pip install segno
#   python3 print/make_qr.py   →  print/qr-attendance.html, print/qr-draw.html
# 만든 HTML 을 브라우저(크롬)에서 열고 인쇄 → 'PDF로 저장', 용지 A4, 여백 없음, 배경 그래픽 켜기.
import io, os, segno
OUT = os.path.dirname(os.path.abspath(__file__)) + '/'

def qr_svg(url):
    q = segno.make(url, error='m')
    buf = io.BytesIO()
    q.save(buf, kind='svg', scale=10, border=0, xmldecl=False, svgns=True, dark='#111111', nl=False)
    s = buf.getvalue().decode()
    # 원래 크기(width/height)를 viewBox 로 바꿔야 상자 크기에 맞춰 통째로 늘어난다
    import re
    w = re.search(r'width="(\d+)"', s).group(1)
    h = re.search(r'height="(\d+)"', s).group(1)
    s = re.sub(r'\s(width|height)="\d+"', '', s, count=2)
    return s.replace('<svg ', f'<svg viewBox="0 0 {w} {h}" preserveAspectRatio="xMidYMid meet" shape-rendering="crispEdges" style="width:100%;height:100%;display:block" ', 1)

PAGES = {
  'attendance': dict(
    url='https://gplation.github.io/3s/#%EC%B6%9C%EC%84%9D', short='gplation.github.io/3s/#출석',
    title='출석 체크', sub='수·금 운동 <b>17:00 ~ 22:00</b><br>정모(매월 둘째 금요일)는 <b>그날 언제든</b>',
    steps=['휴대폰 카메라로 QR 코드를 찍으세요', '처음 한 번만 <b>내 이름</b>을 고르세요', '<b>출석하기</b> 버튼을 누르면 끝!'],
    note='잘못 눌렀으면 한 번 더 누르면 취소됩니다.'),
  'draw': dict(
    url='https://gplation.github.io/3s/#%ED%8E%B8%EC%84%B1', short='gplation.github.io/3s/#편성',
    title='정모 대진 보기', sub='조 편성 · 대진을 <b>모든 회원이 같이</b> 봅니다<br>바뀐 대진도 자동으로 반영됩니다',
    steps=['휴대폰 카메라로 QR 코드를 찍으세요', '<b>오늘 편성</b>에서 우리 조 대진과<br>핸디캡(금지 기술)을 확인하세요', '경기가 끝나면 <b>결과 입력</b>으로 점수 저장'],
    note='대진이 안 보이면 잠시 후 새로고침해 주세요.'),
}

def half(p, svg):
    steps = ''.join(f'<li><span class="n">{i+1}</span><span>{t}</span></li>' for i, t in enumerate(p['steps']))
    return f'''<section class="half">
  <div class="qrcol">
    <div class="qr">{svg}</div>
    <div class="cap">카메라로 찍으세요</div>
  </div>
  <div class="txt">
    <div class="club">3S 스쿼시 기록실</div>
    <h1>{p['title']}</h1>
    <p class="sub">{p['sub']}</p>
    <ol>{steps}</ol>
    <p class="note">{p['note']}<br>처음 접속하는 휴대폰은 <b>회원 확인 퀴즈 1문제</b>를 풉니다.</p>
    <div class="url">{p['short']}</div>
  </div>
</section>'''

CSS = '''
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: 'Noto Sans KR', sans-serif; color: #111; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.sheet { width: 210mm; height: 297mm; display: flex; flex-direction: column; overflow: hidden; }
.half { height: 148.5mm; padding: 14mm 14mm 12mm; display: flex; gap: 11mm; align-items: center; }
.qrcol { flex: 0 0 82mm; display: flex; flex-direction: column; align-items: center; gap: 3mm; }
.qr { width: 82mm; height: 82mm; padding: 9mm; border: 0.4mm solid #bbb; border-radius: 4mm; background: #fff; }
.cap { font-size: 11pt; font-weight: 700; letter-spacing: 0.5pt; }
.txt { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.club { font-size: 11pt; font-weight: 700; color: #444; letter-spacing: 0.4pt; }
h1 { margin: 1.5mm 0 3mm; font-size: 34pt; line-height: 1.1; font-weight: 800; letter-spacing: -0.5pt; }
.sub { margin: 0 0 5mm; font-size: 12.5pt; line-height: 1.5; padding: 2.5mm 3.5mm; border: 0.4mm solid #111; border-radius: 2.5mm; }
ol { list-style: none; margin: 0 0 4mm; padding: 0; display: flex; flex-direction: column; gap: 2.6mm; }
li { display: flex; gap: 3mm; align-items: flex-start; font-size: 12pt; line-height: 1.4; }
li .n { flex: 0 0 7mm; height: 7mm; border-radius: 50%; border: 0.5mm solid #111; display: inline-flex; align-items: center; justify-content: center; font-weight: 800; font-size: 11pt; }
.note { margin: 0 0 3mm; font-size: 9.5pt; line-height: 1.5; color: #333; }
.url { font-size: 9.5pt; color: #333; font-family: 'Noto Sans KR', sans-serif; }
.cut { height: 0; border-top: 0.35mm dashed #777; position: relative; }
.cut span { position: absolute; left: 50%; top: -2.6mm; transform: translateX(-50%); background: #fff; padding: 0 3mm; font-size: 8pt; color: #666; }
'''

for key, p in PAGES.items():
    svg = qr_svg(p['url'])
    html = f'''<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>3S {p['title']} QR</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;700;800&display=swap" rel="stylesheet">
<style>{CSS}</style></head><body>
<div class="sheet">{half(p, svg)}<div class="cut"><span>자르는 선</span></div>{half(p, svg)}</div>
</body></html>'''
    open(OUT + f'qr-{key}.html', 'w').write(html)
    print('wrote', key)
