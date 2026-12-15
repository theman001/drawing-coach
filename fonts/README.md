# 자체 호스팅 폰트

IBM Plex Sans KR (400, 700) + IBM Plex Mono 라틴 (500, 600). SIL Open Font License 1.1 (`LICENSE-*.txt`).
외부 CDN을 쓰지 않으려고 파일을 repo에 넣었다. 한글은 `unicode-range`로 조각나 있어서, 브라우저는 화면에 쓰인 글자의 조각만 받는다.
Sans KR의 600은 별도 파일이 없어 700으로 그려진다. 서비스 워커의 미리 캐시(`SHELL`)에는 넣지 않았다. 오프라인에서 처음 보는 글자는 시스템 글꼴로 보인다.

다시 만드는 법 (앱 런타임은 npm 패키지를 쓰지 않는다. 임시 폴더에서만):
```bash
mkdir /tmp/f && cd /tmp/f && npm init -y && npm i @fontsource/ibm-plex-sans-kr @fontsource/ibm-plex-mono
# 각 패키지의 400.css/700.css(Sans KR), latin-500.css/latin-600.css(Mono)에서 woff2만 골라
# fonts/files/로 복사하고, @font-face의 src를 woff2 하나로 줄여 fonts/fonts.css에 모은다.
```
