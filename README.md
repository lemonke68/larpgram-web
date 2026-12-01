# Larpgram Web

Десктопный веб-клиент Larpgram. В общем checkout `element-fork` план выпуска и журнал приёмки находятся в соседнем каталоге `docs/`. [Источники иконок Android](ANDROID-ICONS.md).

Production serves release `8908b95` at [larpgram.mango-kokos.ru](https://larpgram.mango-kokos.ru/). In the parent checkout, `docs/WEB-PLAN.md` tracks the next tasks and `docs/STATUS.md` records deployments and acceptance checks.

## Запуск

Node >=22, `npm ci`, `npm run dev`. Открыть http://127.0.0.1:5173/.
`npm run build` — TypeScript и production-сборка; `npm test` проверяет escrow, cross-signing, голосовые и выбор режима звонка.

The loopback Vite server proxies `/account`, `/escrow`, `/_matrix`, and `/gif-proxy`. Production Nginx serves the static build and proxies the same API routes on the app origin. It also serves Matrix discovery through `/.well-known/matrix/client`.

## Реализовано в клиенте

Вход через account (включая код), Matrix password login, сохранение токена и device ID
в localStorage, Rust/WASM crypto в IndexedDB, Web Locks на одну вкладку.
Токен хранится на этом origin; пароль и ключ восстановления не сохраняются.
После входа клиент использует введённый пароль для автоматического восстановления
истории и подтверждения нового веб-устройства. Если восстановление не удалось,
его можно повторить в настройках. При перезагрузке используются локальные ключи.
Восстановление читает escrow в формате Argon2id v19 и AES-GCM с user ID в AAD. При смене пароля из профиля существующий ключ перезапаковывается новым паролем. Серверный сценарий смены пароля и записи escrow остаётся на приёмку.
Ключ открывает secret storage, откуда SDK получает ключ backup; reset/bootstrap новых
ключей не вызываются. Ручной recovery key тоже поддерживается.
Чаты с догрузкой истории, локальными черновиками по комнатам, текстом и зашифрованными файлами. При скачивании проверяется хэш. В едином профиле доступны редактор, «Избранное» через Matrix account data и отдельные экраны настроек, в том числе аккаунт, уведомления и устройства.
Выход через account/sessions/end с последующей очисткой локальных SDK stores.

Matrix folders appear above the chat list. The Archive button sits next to New Chat, and the list can be resized.
В ленте есть отдельные дорожки для голосовых и музыки. Верхний плеер сохраняет
воспроизведение при смене чата и открывает очередь из загруженных треков исходной
комнаты. Плеер распознаёт FLAC в аудиособытиях и вложениях с расширением файла.
Нажатие на стикер открывает доступный набор по дескриптору события или по MXC.
The chat header opens the contact profile and shared media. Chat actions are in the overflow menu. The contact gallery shows categories with available content and discovers additional categories as it loads older history. Photo and video messages place captions below the media. Visual albums share one delivery indicator, and video notes play inline and expand during playback.
Голосовые: запись (MediaRecorder, ogg/opus → webm/opus → mp4), отмена, предпрослушивание
с волной, лимит 5 минут, остановка при отключении микрофона, шифрованная отправка
m.audio с MSC3245 voice и MSC1767 audio (duration, waveform MSC3246 0..1024 — тот же
формат, что шлёт Android через Rust SDK). Входящие голосовые и аудио: волна и
длительность из msc1767, воспроизведение, скорость 1/1.5/2, скачивание.
Звонки: Element Call как React-компонент поверх нашего MatrixClient
(`src/Call.tsx`, ленивый чанк — основной бандл не раздувается). Сборка из
`../element-call-interface` @ 9f7c35c + interface.patch (`pnpm build:component`),
завендорена в `vendor/element-call-component` (пересборка: повторить build и
rsync component/dist). Шим `src/matrixrtc-shim.ts` добавляет
guard isLivekitTransportConfig и адаптирует joinRTCSession/leaveRoomSession к join/leave на той же сессии. Vite подставляет шим для matrix-js-sdk/lib/matrixrtc. Компонент
собран против develop-снимка js-sdk 42.2.0, а у нас релиз 45.0.0 с новой
структурой транспортов. Start audio calls from the chat header and video calls from its overflow menu. The call intent depends on the room and whether a call is already active.
Транспорт: well-known org.matrix.msc4143.rtc_foci → livekit-jwt-service на
matrix.mango-kokos.ru. Preflight обоих JWT-маршрутов для локального Web прошёл. На рабочем Synapse включён MSC4075 для доставки Android-уведомлений о звонках.

## Проверено 2026-11-02

- Account /health: 200. Preflight /login/start: 200 без CORS-заголовков.
- Matrix well-known: homeserver, MAS и LiveKit JWT service опубликованы.
- Через локальный прокси: страница 200, account health 200, escrow без токена 401.
- npm run build: успешно; WASM попал в dist. Есть предупреждение о размере JS bundle.
- npm test: 3/3. Независимый Python argon2-cffi/cryptography fixture, Unicode-пароль;
  неправильный пароль, другой AAD, повреждённый ciphertext и чрезмерная память отклоняются.
- Браузер: экран входа отображается; во второй вкладке вход заблокирован.

## Release and acceptance

The 2026-11-29 production build passed all 14 tests. The signed-in production check covered the updated timeline and contact profile. Public HTTPS checks covered the HTML, assets, Matrix discovery and versions, account health, and GIF proxy.

Владелец подтвердил входящий звонок Web → Android и обычные Android-уведомления.
При тестировании двух аккаунтов на одном телефоне Larpgram может отфильтровать
уведомление от второго аккаунта. Старая история в текущем Web-сеансе в целом читается.
На изолированных данных в Chromium проверены профиль, медиа, очередь музыки, архив
и панель вложений. Сборка и 14 тестов прошли.

Открыты восстановление в чистом профиле браузера на текущей сборке, серверные записи
профиля и аккаунта, «Избранное» на обеих платформах, звонок Android → Web, Web Push,
федерация и приёмка Edge/Safari. Для передачи Web Lock после закрытия активной вкладки
обновите ожидающую вкладку.

## Живая приёмка входа и восстановления — 2026-11-02

Владелец вошёл через локальный UI и выполнил восстановление паролем.
SDK сообщил импорт 127 ключей. В выбранном зашифрованном тестовом чате старые
сообщения и метаданные вложений сменились с ошибки расшифровки на содержимое.
После перезагрузки страницы вход сохранился, список чатов загрузился повторно,
тот же тестовый чат расшифровался без повторного пароля/восстановления.
Это подтверждает вход, восстановление backup и сохранность локальной криптобазы.
Скачивание файлов и новый двусторонний обмен с Android ещё не проверены.
Сообщения агент не отправлял; пароли/токены/содержимое переписки в отчёт не включены.

## Cross-signing веб-устройства — 2026-11-02

По сообщению владельца новый текст Android → веб и веб → Android доставлен.
Android помечает веб-отправителя как устройство, не проверенное владельцем.
Найден пропуск: recover загружал backup, но не импортировал существующую
cross-signing identity. Добавлен verifyOwnDevice: чтение трёх существующих
секретов подписи, importSecretsBundle, crossSignDevice только текущего device ID,
проверка signedByOwner и crossSigningVerified. При отсутствии секретов ошибка;
bootstrap/reset не вызываются. Сборка и 6 тестов прошли. Живая приёмка подписи пройдена владельцем (см. итог ниже).
Файловый обмен владелец пока отдельно не подтвердил.

## Приёмка cross-signing — 2026-11-02

Владелец повторил восстановление в исправленном веб-клиенте и подтвердил:
два ранее отправленных сообщения на Android теперь отображаются без пометки
«Зашифровано устройством, не проверенным его владельцем».
Подтверждены по живому UI/отчёту владельца: вход, импорт 127 ключей и чтение
старой истории, сохранение сессии и расшифровки после перезагрузки, новый текст
Android → веб и веб → Android, подтверждение веб-устройства через существующую
cross-signing identity. Сброс/пересоздание ключей не выполнялись.
Отдельное открытие переданного файла на Android и скачивание/расшифровка
Android-файла в вебе пока явно не подтверждены. Следующие проверки этапа 1:
файлы в обе стороны, затем голосовые, звонки, push и федерация.

### GIF в интерфейсе

В Vite маршрут `/gif-proxy` перенаправляется на существующий сервис
`https://gifs.mango-kokos.ru`. В окружении со статической сборкой нужен
тот же reverse proxy для `/gif-proxy/featured`, `/gif-proxy/search` и
`/gif-proxy/media`, со снятием префикса `/gif-proxy`. Скачанная GIF
проходит через обычный предпросмотр и отправку вложения Matrix.
