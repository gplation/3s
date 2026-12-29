# 인쇄용 QR 안내문

A4 한 장에 같은 안내문이 위아래로 2부 들어 있습니다. 인쇄한 뒤 가운데 '자르는 선'으로 자르면 됩니다.

| 파일 | 내용 | QR 주소 |
|---|---|---|
| `3s-qr-attendance.pdf` | 출석 체크 | https://gplation.github.io/3s/#출석 |
| `3s-qr-draw.pdf` | 정모 대진 보기 | https://gplation.github.io/3s/#편성 |

인쇄: 용지 A4, 배율 100%(실제 크기), 여백 없음. 흑백 프린터도 괜찮습니다.

문구를 고치려면 `make_qr.py` 의 내용을 바꾸고 `pip install segno` 후 `python3 print/make_qr.py` 를 실행해
`qr-attendance.html`, `qr-draw.html` 을 다시 만든 뒤, 크롬에서 열어 인쇄 → 'PDF로 저장'(A4, 여백 없음, 배경 그래픽 켜기)합니다.
