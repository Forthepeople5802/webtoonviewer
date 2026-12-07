# Webtoon Viewer (PC)

만화·웹툰·PDF·EPUB·TXT를 보는 Windows용 뷰어입니다. Electron으로 만들었습니다.

## 실행

```powershell
npm install
npm start
```

- 개발자 도구와 함께 실행: `npm run dev`
- 파일을 바로 열기: `npx electron . "D:\웹툰\작품 1화.zip"`
- 테스트용 샘플 만들기: `npx electron tools/make-samples.js` (`samples/` 폴더에 생성)

## Windows 실행 파일 만들기

```powershell
npm run dist
```

`dist\` 폴더에 두 파일이 생깁니다.

| 파일 | 설명 |
|---|---|
| `WebtoonViewer-Setup-<버전>.exe` | 설치 파일. 바탕화면·시작 메뉴 바로가기를 만들고, CBZ·EPUB을 "연결 프로그램"으로 등록합니다 |
| `WebtoonViewer-Portable-<버전>.exe` | 설치 없이 바로 실행하는 단일 파일 (USB에 넣어 다녀도 됨) |

- 아이콘을 다시 만들려면 `npm run icon`(→ `build\icon.png`)을 실행합니다.
- 코드 서명을 하지 않았기 때문에 처음 실행하면 Windows SmartScreen 경고가 뜰 수 있습니다. **추가 정보 → 실행**을 누르면 됩니다.
- 읽은 기록은 `%APPDATA%\webtoon-viewer\library.json`에 저장됩니다. 설치판과 포터블판이 같은 기록을 씁니다.

## 지원 형식

| 형식 | 보기 방식 |
|---|---|
| ZIP · CBZ · 이미지 폴더 | 만화(쪽 넘김) / 웹툰(세로 스크롤), 처음 몇 쪽의 비율로 자동 선택 |
| PDF | 만화 / 웹툰 방식 모두 가능 (pdf.js) |
| EPUB | 쪽 넘김 / 스크롤, 목차 (epub.js) |
| TXT | 스크롤, 인코딩 자동 판별 (UTF-8 · UTF-16 · EUC-KR/CP949) |

## 이중 압축

압축파일 안에 이미지가 없고 ZIP·CBZ·PDF·EPUB·TXT가 들어 있으면 "묶음"으로 엽니다.

- 안쪽 파일은 `바깥.zip|폴더/안쪽.zip` 형태의 가상 경로로 가리킵니다. 세 겹 이상도 같은 방식입니다.
- 안쪽 압축파일은 메모리에서 바로 엽니다. 300MB가 넘으면 임시 폴더에 풀었다가 종료할 때 지웁니다.
- 묶음을 다시 열면 마지막으로 읽던 회차를 엽니다. 그 회차를 완독했다면 다음 회차를 엽니다.
- 아래 바의 회차 목록과 이전/다음 화로 묶음 안을 이동합니다. 묶음의 끝에서는 같은 폴더의 다음 파일로 넘어갑니다.
- 최근 목록에서는 한 묶음이 카드 하나로 표시됩니다.

## 구조

```
src/main/main.js      창, app:// · book:// 프로토콜, IPC
src/main/archive.js   ZIP 읽기(한글 파일명 CP949 처리), 자연 정렬, 이전/다음 화 찾기
src/main/store.js     읽은 위치·읽음 상태·설정 저장 (%APPDATA%/webtoon-viewer/library.json)
src/main/preload.js   화면에 공개하는 API
src/renderer/         화면 (app.js, sources.js, viewers/*)
```

이미지는 압축을 풀지 않고 `book://img/<책>/<쪽>` 주소로 필요한 쪽만 읽어서 보여 줍니다.
