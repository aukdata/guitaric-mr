# Guitaric MR

Meta Quest 3 のパススルー（MR）表示で、手元のギターを見たまま TAB 譜どおりに弾けているかを判定する練習アプリです。[Guitaric](https://github.com/aukdata/guitaric) の判定・TAB 描画・曲データを使っています。

**https://aukdata.github.io/guitaric-mr/**

## 使い方

1. Quest のブラウザで上の URL を開き、曲を選びます。
2. 右上のゴーグルのボタンで MR に入ります（初回はマイクと MR の許可を求められます）。
3. 目の前にパネルが浮かびます。弾くと判定され、正しく弾けたら次の音・コードへ進みます。

パネルの内容:

- 今の段の TAB（大きく）と次の段（小さく）。TAB の音を指すとそこへ移動
- 指板図：今押さえる場所（青い丸と数字）と次に押さえる場所（白い輪）。ミュートする弦は ×
- 判定の結果（足りない音・余計な音）と入力レベル
- ボタン：最初から / 前へ / 次へ / お手本の再生 / 小節ループ / クリック（4分・8分）/ 速さ / マイク / パネルを正面に戻す / MR を終わる

### 手を離さずに操作

ボタンを1秒見つめると押せます（見ているボタンが下から色で満ちていきます）。

操作:

- コントローラーのトリガー、または手で指をつまむ（ピンチ）とボタンを押せます
- パネルの上の帯をつまんで（またはパネル上でグリップを握って）動かせます。動かしている間はスティックの上下で近づける・遠ざけることができます

PC やスマートフォンのブラウザでも、同じパネルを画面上で使えます（MR のボタンは対応する端末でだけ表示されます）。

## 曲

- [Guitaric](https://aukdata.github.io/guitaric/) と同じサイト（aukdata.github.io）にあるので、同じブラウザで Guitaric に保存した曲がそのまま一覧に出ます。曲の作成・編集は Guitaric で行います（一覧の鉛筆ボタン）。
- 一覧の … から、曲を QR コードや共有リンクで送れます（1曲ずつは各曲の …、全曲まとめては一覧の右上の …）。長いときは QR コードが複数枚に分かれ、自動で切り替わります。
- QR コードの読み取りは一覧の … から（カメラを使います）。Guitaric で作った QR コード・リンクも読めます。Quest では、サイトの設定（アドレスバー左の鍵）で「ヘッドセットのカメラ」を許可すると読み取れます。
- 一覧の … から `.guitaric.json` の読み込み・書き出しもできます。形式は Guitaric と同じなので、PC の Guitaric で書き出したファイルを Quest で読み込む、という使い方もできます。

## 構成

素の HTML / CSS / JavaScript（ライブラリなし、WebXR + WebGL、Web Audio API）。

| ファイル | 内容 |
| --- | --- |
| `index.html` `css/xr.css` | 曲の一覧と練習画面 |
| `js/main.js` | 曲の一覧、練習の進行、マイク、お手本の再生 |
| `js/share.js` | 共有リンク・QR コード（Guitaric の share.js を MR の一覧向けに変えたもの） |
| `js/vendor/` | QR コードの生成（qrcode-generator, MIT）と読み取り（jsQR, Apache-2.0） |
| `js/panel.js` | 練習パネル（canvas に描画。画面上と MR で共通） |
| `js/xr.js` | MR（WebXR `immersive-ar`）：パネルの表示、ポインター、移動、見つめて押す |
| `js/shared/` | Guitaric からコピーした共通ファイル（判定 `judge.js`、TAB 描画 `tab.js`、曲ファイル `songio.js` など） |
| `css/style.css` | Guitaric と同じスタイル |
| `sw.js` `manifest.webmanifest` | PWA（オフライン対応） |

`js/shared/` と `css/style.css` は Guitaric の同名ファイルのコピーです。Guitaric 側を直したら同じものをコピーしてください。

`main` ブランチが GitHub Pages に公開されます。
