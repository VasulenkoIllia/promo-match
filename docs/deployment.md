# Деплой

Команди на сервері виконує власник, по одній, кожна з позначкою «на Mac» чи «на сервері після ssh». Перед кожною зміною бекап і план відкату. Сервер спільний з іншими проєктами: скрипти `deploy/` торкаються лише свого проєкту compose `promo-match`, своїх тек і старих образів цього репозиторію, без `prune` і `down -v`.

## Сервер (огляд власника 2026-11-07, лише читання)
| Що | Значення |
|---|---|
| Система | Ubuntu 24.04, x86_64, 8 ядер, Docker 29, Compose v5; користувач у групі `docker`; git і cron є; часовий пояс Europe/Kyiv, NTP синхронізований |
| Пам'ять | 15 ГБ, доступно близько 7 ГБ, swap зайнятий частково (2026-12-08: доступно 10 ГБ, swap 1,4 з 4 ГБ і не пишеться, swappiness 10, тиску на пам'ять немає). Тому ліміти пам'яті обов'язкові: `APP_MEM_LIMIT` 1g, `WORKER_MEM_LIMIT` 2g, `DB_MEM_LIMIT` 7g у `.env` з 2026-12-23, типово 5g (до 2026-12-08 2g; розділ «Пам'ять бази») |
| Диск | вільно близько 184 ГБ на тому ж диску, що й тека Docker |
| Traefik | у Docker, мережа `proxy`, entrypoint `websecure`, resolver `cf`, як у сусідніх проєктах: ці значення йдуть у `.env` |
| `forwardedHeaders` | у статичній конфігурації не задано. Traefik не довіряє `X-Forwarded-For` клієнта й ставить туди адресу з'єднання; застосунок довіряє лише приватним адресам (Traefik у мережі Docker), тож `request.ip` це адреса, з якої прийшли до Traefik. Запис DNS іде через проксі Cloudflare (рішення власника 2026-11-07), тож це адреса вузла Cloudflare. Тому ліміти спроб на адресу беруть `CF-Connecting-IP`, лише коли `request.ip` з діапазонів Cloudflare (з 2026-11-07, docs/integrations.md, «Логін») |
| Postgres поруч | є на хості й в інших контейнерах (16 і 18). Наш окремий контейнер `pgvector/pgvector:0.8.7-pg18-trixie`, порт не публікується |
| Вихід | до API і CDN усіх постачальників, Gemini, Anthropic, GitHub і GHCR є (2026-11-07) |
| Мережі Docker | 21 мережа bridge; типові пули Docker дають близько 31, наш compose додає одну (`app-net`). Коли пули скінчаться, нова мережа не створиться (`all predefined address pools have been fully subnetted`, так сталося на Mac під час репетиції), і деплой зупиниться на кроці бази |

## Як код потрапляє на сервер
- Репозиторій публічний на GitHub (docs/decisions.md, 2026-11-07). Кожен push у `main` запускає `.github/workflows/ci.yml`:
  - `verify`: pnpm версії `packageManager` через `npm install --global` (у Node 26 немає corepack), `pnpm install --frozen-lockfile` і `pnpm run check`;
  - `security`: gitleaks по всій історії (правила за замовчуванням і `.gitleaks.toml` у корені: правило `generic-api-key` пропускає лише хеші sha256 у `web-erp/kit-files.json`, бо назви файлів кіта на кшталт `password.ts` поруч із хешем схожі на ключ; виняток стоїть на правилі, бо глобальний з `paths` пропускає файл цілком), `pnpm audit --prod` продакшн-пакетів рівня high, автор кожного коміту з `COMMIT_AUTHOR_EMAIL` і без `Co-authored-by`, shellcheck скриптів `deploy/`, `docker compose config -q`;
  - `image`: збірка, Trivy (CRITICAL зупиняє), пробний старт до `/health`, публікація `ghcr.io/vasulenkoillia/promo-match:sha-<повний коміт>`;
  - `clean-images`: `deploy/clean-images.sh` через `gh api` лишає 30 найновіших версій пакета з тегом і не видаляє образ свого запуску; версій без тегу не чіпає (зараз кожен push це один маніфест з тегом, а дочірні маніфести індексу були б без тегу); збій чистки деплой не зупиняє. Якщо 30 і більше push пройшли без деплою, образ на сервері зникне з GHCR, хоч локальна копія лишиться. Замість `actions/delete-package-versions`, у якої немає версії на Node 24 (рішення власника 2026-11-07);
  - `deploy`: лише коли змінна репозиторію `DEPLOY_ENABLED` дорівнює `true`.
- На pull request workflow не запускається: у публічному репозиторії чужі PR нічого не отримують.
- Сервер нічого не збирає. Він тягне образ і бере з нього лише `docker-compose.yml` і `deploy/deploy.sh`, і то лише ту версію, чий хеш власник дозволив (`approved-infra.sha256`). Образ може змінити застосунок у контейнері, але не хост. Звичайний реліз цих двох файлів не міняє й проходить сам.
- Push лише на слово власника. Стара історія з доменом клієнта лишається локально в гілці `archive/pre-public` (розділ «Публікація репозиторію»).

## Теки на сервері
| Тека | Що там |
|---|---|
| `/var/www/projects/promo-match` | `.env` (0600); `release/` (`docker-compose.yml` і `deploy/deploy.sh` з образу, замінюються кожним деплоєм); `release.prev/` (те саме від останнього релізу, що запрацював, звідси автовідкат бере compose); `current_tag`, `previous_tag`; `backups/` (дампи перед деплоєм і щоденні); `deploy.log`, `failed-start.log`, `nightly.log`, `backup.log`, `restore-check.log`; `.deploy.lock`, `.nightly.lock`, `.restore-check.lock` |
| `/var/www/projects/promo-match-deploy` | `deploy-entry.sh`, `backup.sh`, `nightly.sh`, `approved-infra.sha256`, `crontab-before-promo-match.txt`. Ставляться руками з образу зі звіркою хешу, реліз їх не оновлює |

- Проєкт compose `promo-match` і том `promo-match_db-data`. Назву `name:` у docker-compose.yml і том не міняти: інакше стартує порожня БД. У кожній ручній команді `--project-name promo-match`.
- `docker compose config` без `-q` виводить секрети, на сервері його не запускати.
- Ручні команди нижче йдуть через функцію `pm`. Її треба визначити в кожній новій сесії ssh, вона лише задає параметри compose:

```bash
pm() { (cd /var/www/projects/promo-match && IMAGE_TAG=$(cat current_tag) docker compose --project-name promo-match --env-file .env -f release/docker-compose.yml "$@"); }
```

## GitHub
| Тип | Назва | Значення |
|---|---|---|
| Секрет | `DEPLOY_SSH_KEY` | приватний ключ деплою |
| Секрет | `DEPLOY_HOST` | адреса сервера без проксі Cloudflare: через проксі SSH не пройде |
| Секрет | `DEPLOY_USER` | користувач SSH |
| Секрет | `DEPLOY_KNOWN_HOSTS` | рядок `ssh-keyscan` сервера |
| Змінна | `COMMIT_AUTHOR_EMAIL` | адреси автора через пробіл: пошта git і `users.noreply.github.com`; без неї job `security` падає |
| Змінна | `DEPLOY_ENABLED` | `true` вмикає job `deploy` |

`GITHUB_TOKEN` видається сам і публікує образ у GHCR. Ключ деплою в `authorized_keys` обмежений `command=` і `restrict`: він уміє лише передати тег у `deploy-entry.sh`. Секрети репозиторію бачить будь-яка гілка, тож бар'єр стоїть на сервері.

## Публікація репозиторію (на Mac, один раз)
Стара історія містить домен магазину клієнта (до 2026-11-07 він був у коді й docs), тому на GitHub іде нова історія з одного коміту з тим самим деревом. Нова історія береться з `HEAD`, тож усе, що має піти на GitHub, спершу закомічене; незакомічені правки в робочій теці не зачіпаються й на GitHub не йдуть.

1. Перевірки дерева й нова історія (пише лише локальний git): збіг домену в дереві й файли агентів (`.claude/`, `CLAUDE.local.md`) мають бути порожніми, gitleaks без витоків, у журналі один коміт.
```bash
cd ~/WebstormProjects/promo_match && git grep -il '<CLIENT_DOMAIN>' HEAD; git ls-files | grep -E '^(\.claude/|CLAUDE)'; gitleaks git --no-banner --redact . && git branch archive/pre-public && P=$(git commit-tree 'HEAD^{tree}' -m 'promo-match: перша публічна версія') && git reset --soft "$P" && git log --oneline | head -3
```
2. Репозиторій без push, потім змінні й секрети (розділ «Перше налаштування», кроки 2-3), потім push. Після push у вкладці Actions зелений запуск з jobs `verify`, `security`, `image`; `deploy` пропущений.
```bash
cd ~/WebstormProjects/promo_match && gh repo create VasulenkoIllia/promo-match --public --source . --remote origin
```
Remote `git@github.com:VasulenkoIllia/promo-match.git`, бо `gh` для github.com має протокол `ssh`: push іде SSH-ключем власника, право `workflow` токена не потрібне (перевірено 2026-11-07). Лише для remote HTTPS: GitHub приймає `.github/workflows/` з токеном, що має право `workflow`, а токен `gh` 2026-11-07 його не мав; додати (на Mac, відкриває браузер, вхід робить власник), очікується `workflow` у `Token scopes`:
```bash
cd ~ && gh auth refresh -h github.com -s workflow && gh auth status
```
```bash
cd ~/WebstormProjects/promo_match && git push -u origin main
```
3. Пакет GHCR має бути публічним, щоб сервер тягнув образ без токена. Перевірка (на Mac, лише читає): очікується `200`. Якщо `401`, у налаштуваннях пакета на GitHub змінити видимість на Public.
```bash
curl -s -o /dev/null -w '%{http_code}\n' "https://ghcr.io/token?scope=repository:vasulenkoillia/promo-match:pull"
```

## Перше налаштування
Порядок: картка «Етап: прод» (міняє власник), «Публікація репозиторію», кроки 1-8, «Перенос бази», «Перший деплой», «Розклад». `<TAG>` це `sha-<повний коміт>`, `<COMMIT>` той самий коміт: `git rev-parse main`.

**1. На сервері після ssh: передумови (лише читає).** `deploy.sh` працює окремою сесією, але `KillUserProcesses=yes` вбив би його разом з SSH. Очікується порожній рядок чи `#KillUserProcesses=no`, тека `/var/www/projects`, порти 22 і 443, три шляхи до команд.
```bash
cd /var/www/projects && systemd-analyze cat-config systemd/logind.conf | grep -i KillUserProcesses; ls -ld /var/www/projects; ss -ltn | grep -E ':(22|443) '; command -v flock timeout setsid
```

**2. На Mac: ключ деплою (пише файл).** Очікується пара файлів у `~/.ssh`.
```bash
ssh-keygen -t ed25519 -N '' -C promo-match-deploy -f ~/.ssh/promo_match_deploy
```

**3. На Mac: секрети й змінні (пише в GitHub).** Ключ хоста спершу йде у файл: порожній результат `ssh-keyscan` зупиняє команду, а файл потрібен для перевірок і відкату з Mac. Очікується відбиток `256 SHA256:... (ED25519)` і `✓ Set` на кожну команду.
```bash
cd ~/WebstormProjects/promo_match && ssh-keyscan -t ed25519 '<HOST>' > ~/.ssh/promo_match_known_hosts && ssh-keygen -lf ~/.ssh/promo_match_known_hosts && gh secret set DEPLOY_KNOWN_HOSTS < ~/.ssh/promo_match_known_hosts && gh secret set DEPLOY_SSH_KEY < ~/.ssh/promo_match_deploy && gh secret set DEPLOY_HOST --body '<HOST>' && gh secret set DEPLOY_USER --body '<SSH_USER>' && gh variable set DEPLOY_ENABLED --body false && gh variable set COMMIT_AUTHOR_EMAIL --body '<AUTHOR_EMAIL> <NOREPLY_EMAIL>'
```

**4. На сервері після ssh: теки й ключ хоста (пише).** Очікуються дві теки `drwx------` і той самий відбиток, що на кроці 3; інший відбиток: зупинитись.
```bash
cd /var/www/projects && mkdir -p promo-match/backups promo-match-deploy && chmod 700 promo-match promo-match/backups promo-match-deploy && ls -ld promo-match promo-match-deploy && ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

**5. На сервері після ssh: `.env` (пише).** Спершу значення без секретів і пароль БД, що генерується в команді й ніде не виводиться (лише літери й цифри, бо він стоїть у `DATABASE_URL`). `EMBED_BUDGET_USD` це ліміт одного запуску ембедінгів; запуск іде після кожної години з імпортом, тож доба коштує не більше цього ліміту на кожну окрему годину імпорту з карток (розділ «Розклад»); `SEARCH_BUDGET_USD` і `QUERY_PARSE_BUDGET_USD` це ліміти доби на ембедінг запиту й розбір його тексту Claude, значення власника 2026-11-07 у docs/decisions.md. Очікується `-rw-------` і назви змінних. Наявний `.env` команда не перезаписує: новий пароль розійшовся б з базою.
```bash
cd /var/www/projects/promo-match && { [ ! -e .env ] || { echo '.env already exists, nothing written'; false; }; } && umask 077 && POSTGRES_PASSWORD=$(openssl rand -hex 24) && printf '%s\n' 'TZ=Europe/Kyiv' 'LOG_LEVEL=info' 'APP_NAME=promo-match' 'APP_DOMAIN=<APP_DOMAIN>' 'TRAEFIK_NETWORK=proxy' 'TRAEFIK_ENTRYPOINT=websecure' 'TRAEFIK_CERTRESOLVER=cf' 'POSTGRES_DB=promo_match' 'POSTGRES_USER=promo_match' "POSTGRES_PASSWORD=$POSTGRES_PASSWORD" 'EMBED_PROVIDER=gemini' 'EMBED_BUDGET_USD=<EMBED_BUDGET_USD>' 'SEARCH_BUDGET_USD=<SEARCH_BUDGET_USD>' 'QUERY_PARSE_BUDGET_USD=<QUERY_PARSE_BUDGET_USD>' > .env && unset POSTGRES_PASSWORD && ls -l .env && cut -d= -f1 .env
```
Потім ключі й адреси фідів, кожне окремо й без показу на екрані: команда питає назву, значення вставляється й не відображається. Порожнє значення пропускається. Очікуються назви всіх змінних.
```bash
cd /var/www/projects/promo-match && umask 077 && for k in AXPOL_LOGIN AXPOL_PASSWORD AXPOL_API_KEY MIDOCEAN_API_KEY MAKITO_CLIENT_ID MAKITO_CLIENT_SECRET INSPIRION_API_KEY BLUECOLLECTION_USERNAME BLUECOLLECTION_PASSWORD GEMINI_API_KEY ANTHROPIC_API_KEY MACMA_FEED_URL EASYGIFTS_FEED_URL EASYGIFTS_IMAGES_URL MACMA_STOCK_URL EASYGIFTS_STOCK_URL ANDA_FEED_TOKEN; do printf '%s: ' "$k"; IFS= read -rs V; echo; [ -z "$V" ] || printf '%s=%s\n' "$k" "$V" >> .env; unset V; done; cut -d= -f1 .env
```

**6. Скрипти з образу (пише).** На Mac (лише читає) хеші скриптів коміту, вони будуть `<HASH_...>`:
```bash
cd ~/WebstormProjects/promo_match && for f in deploy-entry backup nightly; do printf '%s ' "$f"; git show <COMMIT>:deploy/$f.sh | shasum -a 256 | cut -d' ' -f1; done
```
На сервері після ssh. Файли беруться через `docker create` і `docker cp`, без запуску коду образу, лягають поруч під іншим іменем і займають місце лише після збігу хешу. Очікується три `OK` і три файли `-rwxr-x---`; без `OK` нічого не встановлюється.
```bash
cd /var/www/projects/promo-match-deploy && docker pull ghcr.io/vasulenkoillia/promo-match:<TAG> && C=$(docker create ghcr.io/vasulenkoillia/promo-match:<TAG>) && for f in deploy-entry backup nightly; do docker cp -q "$C:/app/deploy/$f.sh" "$f.sh.new"; done; docker rm "$C" >/dev/null; chmod 600 ./*.sh.new && printf '%s\n' '<HASH_DEPLOY_ENTRY>  deploy-entry.sh.new' '<HASH_BACKUP>  backup.sh.new' '<HASH_NIGHTLY>  nightly.sh.new' | sha256sum -c - && for f in deploy-entry backup nightly; do chmod 750 "$f.sh.new" && mv -f "$f.sh.new" "$f.sh"; done && ls -l ./*.sh
```

**7. Дозволити `docker-compose.yml` і `deploy.sh` образу (пише).** На Mac (лише читає) хеш пари з коду:
```bash
cd ~/WebstormProjects/promo_match && (git show <COMMIT>:docker-compose.yml; git show <COMMIT>:deploy/deploy.sh) | shasum -a 256
```
На сервері після ssh. Очікується рядок того самого хешу.
```bash
cd /var/www/projects/promo-match-deploy && docker run --rm --entrypoint cat ghcr.io/vasulenkoillia/promo-match:<TAG> /app/docker-compose.yml /app/deploy/deploy.sh | sha256sum | cut -d' ' -f1 >> approved-infra.sha256 && chmod 600 approved-infra.sha256 && cat approved-infra.sha256
```

**8. На сервері після ssh: обмежений ключ (пише).** `<PUBLIC_KEY>` це вміст `~/.ssh/promo_match_deploy.pub` з Mac. Команда лишає копію `authorized_keys.bak-promo-match` і додає перенос рядка, якщо його немає. Очікується `1`.
```bash
cd ~/.ssh && cp -p authorized_keys authorized_keys.bak-promo-match && { [ -z "$(tail -c1 authorized_keys)" ] || echo >> authorized_keys; } && echo 'command="/var/www/projects/promo-match-deploy/deploy-entry.sh",restrict <PUBLIC_KEY>' >> authorized_keys && grep -c promo-match-deploy authorized_keys
```
На Mac: перевірка обмежень, сервер має відмовити. `-F /dev/null` обов'язковий: без нього `ssh` може взяти основний ключ з агента. Очікується `deploy-entry: expected: <sha-tag> [--skip-migrate]`, `PTY allocation request failed`, `remote port forwarding failed` і ніде немає `uid=`.
```bash
cd ~ && S=(ssh -F /dev/null -i ~/.ssh/promo_match_deploy -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=~/.ssh/promo_match_known_hosts); "${S[@]}" '<SSH_USER>@<HOST>' 'id; hostname' 2>&1; "${S[@]}" '<SSH_USER>@<HOST>' 'sha-1234567; id' 2>&1; "${S[@]}" -tt '<SSH_USER>@<HOST>' </dev/null 2>&1; "${S[@]}" -o ExitOnForwardFailure=yes -R 15999:127.0.0.1:22 '<SSH_USER>@<HOST>' 'id' 2>&1
```

## Перенос бази (крок 5, один раз)
Вектори Gemini переносимо базою, не перераховуємо (рішення власника 2026-11-07). У копію не йдуть користувачі, сесії, запрошення, клієнти, замовлення з пропозиціями й підтвердженнями, оцінки й журнал пошуків (`TRUNCATE`, не `DROP`: таблиці лишаються), а також вектори, якими сервер не шукає: `voyage-multimodal-3.5/1024` і `gemini-embedding-2-brand-free/1536`. Прочитані запити (`query_reading`) і свої товари лишаються. Набір міграцій у копії той самий, що в коміті, з якого зібрано образ (19 міграцій, остання `20261107112038_user_roles_invites`).

**1. На Mac: план (лише читає).** Друкує лічильники робочої бази за `deploy/counts.sql` і що лишиться поза копією.
```bash
cd ~/WebstormProjects/promo_match && deploy/export-db.sh
```

**2. На Mac: копія й дамп (пише локально).** Створює локальну базу `promo_match_export`, чистить її, робить `VACUUM`, лічильники й `pg_dump -Fc` у `output/export/` з правами 600 (у дампі закупівельні ціни). Робоча база лише читається. Наприкінці розмір, sha256 і різниця лічильників: мають зникнути лише вектори Voyage й brand-free, а рядки користувачів, сесій, запрошень, акаунтів (`user_profile`), клієнтів, оцінок, журналу пошуків і налаштувань пошуку стати 0. Якщо `promo_match_export` уже є, скрипт зупиняється; стару копію прибрати свідомо: `docker compose -f docker-compose.dev.yml exec db sh -c 'dropdb -U "$POSTGRES_USER" promo_match_export'`.
```bash
cd ~/WebstormProjects/promo_match && deploy/export-db.sh --write
```

**3. На Mac: дамп на сервер (пише на сервер).** Напряму, `-p` зберігає права 600. Потім на сервері після ssh sha256 має збігтися з тим, що надрукував крок 2.
```bash
cd ~/WebstormProjects/promo_match && scp -p output/export/<DUMP> '<SSH_USER>@<HOST>:/var/www/projects/promo-match/backups/'
```
```bash
cd /var/www/projects/promo-match/backups && ls -l <DUMP> && sha256sum <DUMP>
```

**4. На сервері після ssh: лише база (пише).** Compose береться з образу, як це робить `deploy-entry.sh`, і запускається лише після збігу хешу з кодом: `<HASH_COMPOSE>` на Mac дає `git show <COMMIT>:docker-compose.yml | shasum -a 256`. Стартує тільки `db` на порожньому томі. Очікується `OK`, `promo-match_db-data` і `healthy`; без `OK` нічого не стартує.
```bash
cd /var/www/projects/promo-match && mkdir -p release && C=$(docker create ghcr.io/vasulenkoillia/promo-match:<TAG>) && docker cp -q "$C:/app/docker-compose.yml" release/docker-compose.yml; docker rm "$C" >/dev/null; echo '<HASH_COMPOSE>  release/docker-compose.yml' | sha256sum -c - && IMAGE_TAG=<TAG> docker compose --project-name promo-match --env-file .env -f release/docker-compose.yml up -d --no-deps --wait db && docker volume ls --format '{{.Name}}' | grep promo-match && docker ps --filter name=promo-match-db --format '{{.Names}} {{.Status}}'
```

**5. На сервері після ssh: відновлення (пише).** В одній транзакції: помилка лишає базу порожньою. Без власників, бо на сервері свій користувач БД. Індекси HNSW будуються заново, це кілька хвилин. Очікується вихід без рядків `error`.
```bash
cd /var/www/projects/promo-match && IMAGE_TAG=<TAG> docker compose --project-name promo-match --env-file .env -f release/docker-compose.yml exec -T -e PGOPTIONS='-c maintenance_work_mem=512MB -c max_parallel_maintenance_workers=0' db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges --exit-on-error --single-transaction' < backups/<DUMP>
```

**6. На сервері після ssh: звірка (лише читає).** Той самий запит, що на Mac, з образу. Вивід надіслати Claude: він має збігтися з `output/export/counts-export-<час>.tsv` рядок у рядок.
```bash
cd /var/www/projects/promo-match && docker run --rm --entrypoint cat ghcr.io/vasulenkoillia/promo-match:<TAG> /app/deploy/counts.sql | IMAGE_TAG=<TAG> docker compose --project-name promo-match --env-file .env -f release/docker-compose.yml exec -T -e PGOPTIONS='-c default_transaction_read_only=on' db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -X -q -At'
```

**Відкат переносу.** До першого деплою на сервері немає нічого нашого, крім цієї бази. Якщо відновлення впало чи лічильники не збіглися: `IMAGE_TAG=<TAG> docker compose --project-name promo-match --env-file .env -f release/docker-compose.yml stop db`, далі разом із Claude і лише з окремого «так» власника видалити том `promo-match_db-data` і повторити з кроку 4. Після першого деплою відкат бази лише з дампу (розділ «Відкат»).

**7. На сервері після ssh: прибрати дамп переносу (рішення власника 2026-11-07).** Коли перший деплой пройшов і є щоденні дампи `scheduled-*`, файл переносу (близько 895 МБ) не потрібен: ротація його не чіпає. Спершу лише читає: очікується один файл `<DUMP>` і щонайменше один `scheduled-*.dump`.
```bash
cd /var/www/projects/promo-match/backups && ls -l promo_match_export-* scheduled-*.dump
```
Потім (пише): видаляє лише цей файл. Очікується, що `ls` його більше не знаходить.
```bash
cd /var/www/projects/promo-match/backups && rm -- <DUMP> && ls -l promo_match_export-* 2>&1 | head -n 1
```

## Перший деплой
**1. На Mac: деплой руками (пише на сервер).** Вивід лише з кроків: `new: <TAG>, running: none`, `== Database`, `dump:` щойно відновленої бази, `== Migrations`, `== Categories`, `== Starting <TAG>`, `== Traefik` і в кінці `== Done: runs <TAG>`. Подробиці (`No pending migrations to apply`, план категорій без змін) у `deploy.log` на сервері. `ServerAliveInterval` обов'язковий: дамп перед деплоєм кілька хвилин нічого не друкує, і 2026-11-07 NAT роутера розірвав тихе з'єднання без keepalive, клієнт висів на `== Database`, а деплой на сервері дійшов до кінця. Тоді стан видно в `deploy.log`.
```bash
ssh -F /dev/null -i ~/.ssh/promo_match_deploy -o IdentitiesOnly=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=6 -o UserKnownHostsFile=~/.ssh/promo_match_known_hosts '<SSH_USER>@<HOST>' '<TAG>'
```

**2. На сервері після ssh: перший адмін (пише).** Самостійної реєстрації немає, а в копії бази користувачів немає. Пароль від 12 знаків питається двічі й не показується. Перед записом команда друкує назву БД.
```bash
cd /var/www/projects/promo-match && pm run --rm --no-deps -e WORKER=users worker node dist/main.js add <LOGIN> --role admin
```

**3. На Mac: перевірка (лише читає).** Очікується `200`. Далі вхід у браузері, пошук текстом, фото й артикулом, екран «Постачальники».
```bash
curl -s -o /dev/null -w '%{http_code}\n' https://<APP_DOMAIN>/ready
```

**4. На Mac: автодеплой (пише в GitHub).** Далі кожен зелений push у `main` іде на сервер.
```bash
cd ~/WebstormProjects/promo_match && gh variable set DEPLOY_ENABLED --body true
```

## Як проходить деплой
1. `deploy-entry.sh`: перевірка тегу, `flock` на `.deploy.lock` (чекає до 15 хвилин деплою скасованого запуску). Імпорт тримає те саме блокування до 3 годин від :17 своєї години (з 2026-12-07 у години з карток постачальників, найчастіше вночі): деплой, що на нього натрапив, через 15 хвилин червоний, нічого не міняє, і його перезапускають у GitHub пізніше (Re-run job `deploy`). Образ береться локально, якщо вже є, інакше `docker pull` (3 спроби по 6 хвилин). З образу копіюються лише `docker-compose.yml` і `deploy.sh`, далі звірка хешу з `approved-infra.sha256`.
2. `deploy.sh` іде окремою сесією й пише в `deploy.log`, SSH лише показує файл. Обрив зв'язку чи скасування запуску в GitHub деплой не перериває. У журнал GitHub, публічний разом з репозиторієм, ідуть лише кроки (`== ...`), дамп і рядки `deploy: ...` з причиною збою; вивід міграцій, compose і застосунку лишається в `deploy.log` на сервері.
3. Перевірка `.env` і мережі Traefik, поточний тег з живого здорового контейнера, інакше з `current_tag`.
4. Дамп `pg_dump -Fc` у `backups/predeploy-*` з перевіркою `pg_restore --list`, поки база ще на старому конфігу; файл отримує назву лише після перевірки, лишаються 3 останні. Місця має бути 2 ГБ плюс два розміри дампа. Якщо база не відповіла, деплой зупиняється: міграції без дампу не йдуть.
5. Міграції сервісом `migrate` з нового образу, ліміт 30 хвилин. Потім спільні категорії (`WORKER=categories`) з файлів нового образу: план, що прибирає понад 20%, зупиняє деплой до заміни застосунку. Запущена версія тим часом працює.
6. `up -d --no-deps --wait app`: compose чекає healthcheck контейнера, а той питає `/ready` (база відповідає).
7. Успіх: теги в `current_tag` і `previous_tag`, видалення старих локальних образів (лишаються 5 і обидва теги), рядок для відкату.
8. Перевірка маршруту: `https://<APP_DOMAIN>/health` через локальний Traefik до 20 секунд. Інакше деплой червоний, а застосунок лишається запущеним: помилка в мітках чи запису DNS.
9. Неуспіх на кроці 6: автовідкат на попередній тег з compose останнього релізу, що запрацював (`release.prev/`, маркер `.live`), лог застосунку в `failed-start.log`, CI червоний.

Скасований запуск дозавершиться на сервері сам. Результат на сервері після ssh (лише читає):
```bash
cd /var/www/projects/promo-match && tail -n 30 deploy.log && cat current_tag
```

## Зміна `docker-compose.yml` або `deploy.sh`
Деплой такого релізу зупиняється з рядком `... is not approved`. Прочитати зміну на Mac (`git diff <СТАРИЙ_КОМІТ>..<COMMIT> -- docker-compose.yml deploy/deploy.sh`), звірити хеш (крок 7 «Першого налаштування»), дописати його в `approved-infra.sha256` і перезапустити job `deploy` у GitHub. Нові `backup.sh`, `nightly.sh` чи `deploy-entry.sh` реліз не ставить: повторити крок 6 для зміненого файлу.

## Пам'ять бази
Правило: уся база має вміщатися в кеш файлів контейнера `db`, тобто `DB_MEM_LIMIT` не менший за розмір бази плюс 1 ГБ. Пошук читає майже всю базу: список через індекс проходить більшість індексу HNSW фото, а точний список (до 20 тис. кандидатів) читає самі вектори з `photo_embedding`. `shared_buffers` (128 МБ), `effective_cache_size` (4 ГБ) і `shm_size` (256 МБ) лишаються як є: кеш тримає ядро, як на локальній копії, і плани запитів ті самі, що в локальних замірах (вибір власника 2026-12-08, docs/decisions.md). МБ і ГБ тут двійкові, як їх друкує Postgres і рахує Docker: 5g це 5120 МБ.

- Замір проду 2026-12-08 з лімітом 2g (лише читання): база 3427 МБ (індекс HNSW фото 729 МБ на 205 тис. векторів, самі вектори фото 1623 МБ, індекс HNSW текстів 79 МБ), контейнер під самий ліміт (2132 з 2147 МБ, з них кеш файлів 2100 МБ), за дві доби життя контейнера 37 475 упирань у ліміт і 4,1 млн сторінок, прочитаних з диска повторно. Хост при цьому мав 10 ГБ доступної пам'яті з 15,6 ГБ. Список фото під фільтром лише мінімального залишку йшов на проді 4,0-6,0 с з `hnsw.scan_mem_multiplier` 2 (того ж дня повернуто до 1) і 1,6 с з 1, з них 69-88% читання з диска; локально, де вся база в кеші, 0,35-0,65 с.
- Замір після релізу з лімітом 5g (2026-12-08, одразу після деплою, той самий скрипт, три запуски поспіль): перший, на холодному кеші щойно перествореного контейнера, 3699 мс (читання з диска 3133 мс, 74 тис. сторінок) проти 6040 мс; з множником 1 549 мс проти 1566 мс; знову з множником 2 667 мс проти 4015 мс: ті самі 72 тис. сторінок прочитано за 264 мс замість 3423 мс. Прочитане лишається в кеші, і прод іде як локальна копія. Холодний перший запуск разовий: дамп перед деплоєм індексів не читає, а старий ліміт 2g витіснив індекс фото з кешу; з 5g дамп індексу вже не витісняє.
- Після першої ночі з 5g (2026-12-09, вивід власника, лише читання; контейнер бази живий 18 год від перестворення, ніч з імпортом і дампом 05:23): база 3428 МБ, кеш файлів контейнера 3117 МБ (близько 91% бази), упирань у ліміт 0 (`max 0`), `workingset_refault_file` 386 тис. сторінок (близько 1,5 ГБ, разом з холодним стартом після перестворення; з лімітом 2g було 4,1 млн за дві доби). Далі повторні читання йдуть разом з пошуками: 5177 сторінок (близько 20 МБ) за 15 хв з трьома пошуками, 1805 за два пошуки, 0 за дві хвилини без пошуків. Тобто ліміту база не досягає, але ядро забирає частину її кешу (на хості вільно 524 МБ при доступних 9,5 ГБ), і пошук дочитує її з диска. Час пошуків за той самий період: docs/integrations.md, «Пошук», підпункт «Прод 2026-12-09».
- Після міграції `embedding_halfvec` (2026-12-28, розділ «Вектори в половинній точності») один фото-вектор займає 8,2 кБ замість 12,3 (3,7 кБ в індексі, 4,1 кБ сам вектор замість 8,3, решта рядок і ключі), вектор тексту 8,4 кБ замість 12,6. Копія прода з 205 тис. фото-векторів зменшилась з 3135 до 2250 МБ.
- Скільки пам'яті треба на всі сайти (розрахунок 2026-12-28, `competitor-g` і `competitor-f` уточнено 2026-12-29): після міграції база прода 3876 МБ (замір того ж дня, до неї 5330). Далі, за розрахунком, сайти додають, з векторами до 5 фото на товар і з рештою рядків: `competitor-b` близько 670 МБ, `competitor-d` 240, `competitor-e` 130, `competitor-c` 1440 (рядки заміряно локально після імпорту, 640 МБ; вектори 79 тис. фото й 21 тис. текстів пораховано), `competitor-g` 910 (рядки заміряно локально після імпорту, 340 МБ; вектори 56 тис. фото й 12 тис. текстів пораховано, 550 МБ; решта англійські тексти), `competitor-f` 110 (рядки близько 30 МБ за середнім розміром рядка локально після імпорту; вектори 7745 фото й 2057 текстів пораховано, 80 МБ); разом база близько 7380 МБ. Без `halfvec` було б близько 9800 МБ.

  | Ліміт | Тримає базу до | Вистачає на |
  |---|---|---|
  | 7g (зараз) | 6144 МБ | `competitor-b`, `-d`, `-e` (база близько 4900 МБ) |
  | 8g | 7168 МБ | ще `competitor-c` (близько 6360 МБ) і рядки `competitor-g` без векторів (близько 6700 МБ) |
  | 9g | 8192 МБ | усі, разом з векторами `competitor-g` (близько 7270 МБ) і `competitor-f` (близько 7380 МБ) |

  Тож 8g ставити перед імпортом `competitor-c`, а 9g перед векторами `competitor-g`: імпорт без векторів у 8g вміщається, з векторами ні. Після імпорту `competitor-g` звірити справжній розмір бази командою нижче: понад 6600 МБ означає 9g до векторів, менше означає, що якогось із попередніх сайтів чи його векторів у базі ще немає, і тоді 9g потрібне перед останнім з них. Перед кожним підняттям перевірити `free -m`: на хості 15,6 ГБ, там працюють і сусідні проєкти.
- Ріст до 2026-12-28 (вектори ще в `vector`): один фото-вектор це близько 12 кБ диска (3,7 кБ в індексі, 8,3 кБ сам вектор), з рештою рядків до 15 кБ. Ліміт 5g тримає базу до 4096 МБ (ліміт мінус 1 ГБ), тобто ще 45-55 тис. фото-векторів. Вектори обох конкурентів (130-160 тис. фото, 1,5-2,3 ГБ) потребують 7g. Після PF Concept (2026-12-10, 46 715 фото-векторів, вивід власника, лише читання) база 4114 МБ, тобто понад 80% ліміту 5g; контейнер 3,97 ГБ, кеш файлів 3,9 ГБ, упирань у ліміт 0 (`max 0`), `workingset_refault_file` 1,38 млн сторінок у контейнері від 2026-12-08 (2026-12-09 було 386 тис.). Уся база в пам'яті на цьому сервері вміщалася приблизно до 400 тис. фото-векторів (1 млн це близько 15 ГБ бази, 2 млн близько 30 ГБ; з `halfvec` близько 11 і 22 ГБ); далі окреме рішення власника: інший сервер чи менший індекс. 2026-12-23 перед векторами `competitor-a` база була 4520 МБ (271 тис. фото-векторів), і ліміт піднято до 7g через `.env` («Підняти ліміт»; база стала здоровою за 6 с). З ними 2026-12-24 база 5301 МБ. Ліміт 7g тримає базу до 6144 МБ, тобто ще близько 55-70 тис. фото-векторів: перед `competitor-b` ліміт знову звірити.
- Кеш файлів переживає перезапуск бази й деплой. Губиться він з перезавантаженням сервера або коли ядро забирає його (наступний пункт): тоді перші пошуки повільні, доки база не прочитається з диска. Розширення `pg_prewarm` не ставимо, це окреме рішення власника.
- Ліміт це стеля, а не резерв: контейнер бере кеш у міру читання бази, і ядро забирає його назад, коли сусіднім проєктам бракує пам'яті. Тоді пошук знову читає з диска: дивитися `free -m` на хості й лічильники нижче.

**На сервері після ssh: розмір бази проти ліміту (лише читає).** Функція `pm` з розділу «Теки на сервері». Очікується розмір бази, рядок `max=... current=...` у байтах, три лічильники пам'яті й рядок `max <число>`. Час піднімати ліміт, коли розмір бази понад 80% ліміту або коли `workingset_refault_file` (сторінки, викинуті з кешу й прочитані знову) швидко росте між двома запусками з проміжком у добу: з лімітом 2g це було 4,1 млн за дві доби. Число `max` довідкове: воно росте й тоді, коли кеш просто дійшов до стелі. Лічильники починаються з нуля в кожному новому контейнері бази, тож порівнювати лише в межах одного.
```bash
cd /var/www/projects/promo-match && pm exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -Atc "SELECT pg_size_pretty(pg_database_size(current_database()))"; cd /sys/fs/cgroup; echo "max=$(cat memory.max) current=$(cat memory.current)"; grep -E "^(file|shmem|workingset_refault_file) " memory.stat; grep "^max " memory.events'
```

### Підняти ліміт
Три кроки, кожен після результату попереднього. Значення на кшталт `7g`. Повернути: кроки 2 і 3 зі старим значенням.

**1. На сервері після ssh: чи вільно (лише читає).** Очікується: рядків `pgrep` немає (нічний запуск, дамп і деплой не йдуть); серед контейнерів лише `promo-match-app-1` і `promo-match-db-1` (ручний імпорт чи ембедінги були б окремим рядком: перестворення бази обірвало б їх, а платний запуск ембедінгів лишив би свою оренду до кінця її строку); у `free` доступної пам'яті більше, ніж додається до ліміту.
```bash
cd /var/www/projects/promo-match && pgrep -fa 'promo-match-deploy|release/deploy/deploy.sh'; docker ps --filter name=promo-match --format '{{.Names}} {{.Status}}'; free -m
```

**2. На сервері після ssh: нове значення в `.env` (пише).** Функція `pmset` з розділу «Конкуренти на проді». Очікується `DB_MEM_LIMIT written`.
```bash
pmset DB_MEM_LIMIT
```

**3. На сервері після ssh: перестворити контейнер бази з тим самим томом (пише).** Поки база стартує (до хвилини), застосунок відповідає помилками, потім перепідключається сам. Очікується `Healthy` для `db` і обидва контейнери в `pm ps`.
```bash
cd /var/www/projects/promo-match && pm up -d --no-deps --wait --wait-timeout 90 db && pm ps
```

### Реліз з лімітом 5g (2026-12-08, один раз)
Пройдено 2026-12-08: кроки нижче лишаються зразком для наступної зміни пам'яті в `docker-compose.yml`. Реліз міняє `docker-compose.yml`, тож деплой зупиниться з `... is not approved`: розділ «Зміна `docker-compose.yml` або `deploy.sh`». Деплой робить дамп на старому контейнері (крок 4 «Як проходить деплой»), потім перестворює контейнер бази з новим лімітом: поки база стартує, застосунок відповідає помилками.

**1. На сервері після ssh, до деплою: чи `.env` задає `DB_MEM_LIMIT` (лише читає, значення не друкує).** Очікується порожній вивід чи `DB_MEM_LIMIT empty`. `DB_MEM_LIMIT set` означає, що типове значення з compose не діє: число міняти кроками «Підняти ліміт».
```bash
cd /var/www/projects/promo-match && awk -F= '/^DB_MEM_LIMIT=/ { print $1, (length($0) > length($1) + 1 ? "set" : "empty") }' .env
```

**2. На сервері після ssh, перед перезапуском job `deploy`: чи вільно.** Крок 1 з «Підняти ліміт». Деплой чекає лише імпорт, а ембедінги нічного запуску йдуть без блокування, тож перестворення бази обірвало б їх.

**3. На сервері після ssh, після деплою: ліміт контейнера бази (лише читає).** Очікується `5368709120`.
```bash
cd /var/www/projects/promo-match && docker inspect --format '{{.HostConfig.Memory}}' "$(pm ps -q db)"
```

Відкат лише ліміту: кроки 2 і 3 «Підняти ліміт» зі значенням `2g`. Відкат релізу: попередній тег з `--skip-migrate` (розділ «Відкат») повертає compose з 2g і ще раз перестворює контейнер бази.

### Вектори в половинній точності (міграція `embedding_halfvec`, один раз)
Пройдено 2026-12-28 релізом `de9add9` (вивід власника): міграція 3 хв 38 с на 331 953 фото-векторах і 30 856 текстах, увесь деплой 11 хв, з них дамп 7; база 5330 МБ, стало 3876; кількість векторів та сама, сім індексів робочі, індекс фото 1117 МБ, текстів 120 МБ; недосяжних текстів 0 з 29 387. Дамп з повною точністю відкладено: `backups/full-vectors-20261228.dump` (2,8 ГБ), крок 4. Кроки нижче лишаються зразком для наступної міграції, що переписує велику таблицю.

Рішення власника 2026-12-28 (docs/decisions.md). Окремих змін у `.env` чи compose немає, міграцію робить звичайний деплой. Команди йдуть через функцію `pm` («Теки на сервері»). Вона будує нові таблиці `photo_embedding` і `text_embedding` поруч зі старими, міняє їх назвами й видаляє старі, усе в одній транзакції. Пошук працює весь час, запис нових векторів чекає кінця.

Репетиція на локальній копії прода (2026-12-28, 205 тис. фото-векторів): близько 2 хвилин; 886 пошуків і 626 ранжувань фото (крок нічного запуску ембедінгів) поруч з міграцією без жодної помилки, вектор, записаний посередині, потрапив у нову таблицю. Ліміт кроку міграцій 30 хвилин. Тимчасово треба близько 3 ГБ диска й до 1,5 ГБ пам'яті контейнера бази на побудову індексу, тож частина кешу витісниться і перші пошуки після деплою будуть повільніші.

**1. На сервері після ssh, до пушу: чи вільно і який розмір бази (лише читає).** Очікується: рядків `pgrep` немає; серед контейнерів лише `promo-match-app-1` і `promo-match-db-1` (запуск ембедінгів чекав би всю міграцію, а в мить заміни таблиць міг би й зірвати її взаємним блокуванням); вільно понад 20 ГБ; `photo_embedding` і `text_embedding` мають тип `vector`. Числа рядків записати для кроку 3.
```bash
cd /var/www/projects/promo-match && pgrep -fa 'promo-match-deploy|release/deploy/deploy.sh'; docker ps --filter name=promo-match --format '{{.Names}} {{.Status}}'; free -m; df -h .; pm exec -T -e PGOPTIONS='-c default_transaction_read_only=on' db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -Atc "SELECT pg_size_pretty(pg_database_size(current_database()))" -c "SELECT attrelid::regclass, atttypid::regtype FROM pg_attribute WHERE attname = '"'"'embedding'"'"' AND attrelid IN ('"'"'photo_embedding'"'"'::regclass, '"'"'text_embedding'"'"'::regclass)" -c "SELECT (SELECT count(*) FROM photo_embedding), (SELECT count(*) FROM text_embedding)"'
```

**2. Пуш у `main` (на слово власника).** Деплой сам робить дамп, потім міграцію. Не близько до :17 години з імпортом і не о 05:23 (дамп).

**3. На сервері після ssh, після зеленого деплою: перевірка (лише читає).** Очікується: обидва типи `halfvec`; ті самі числа рядків, що в кроці 1; база близько 3900 МБ; сім індексів, усі `t`, у `text_embedding_gemini_1536_hnsw` ще `{ef_construction=200}`; жодної таблиці з `_half` у назві.
```bash
cd /var/www/projects/promo-match && pm exec -T -e PGOPTIONS='-c default_transaction_read_only=on' db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -At' <<'SQL'
SELECT pg_size_pretty(pg_database_size(current_database()));
SELECT attrelid::regclass, atttypid::regtype FROM pg_attribute WHERE attname = 'embedding' AND attrelid IN ('photo_embedding'::regclass, 'text_embedding'::regclass);
SELECT (SELECT count(*) FROM photo_embedding), (SELECT count(*) FROM text_embedding);
SELECT c.relname, i.indisvalid, c.reloptions, pg_size_pretty(pg_relation_size(c.oid)) FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE i.indrelid IN ('photo_embedding'::regclass, 'text_embedding'::regclass) ORDER BY 1;
SELECT relname FROM pg_class WHERE relname LIKE '%\_embedding\_half%';
SQL
```
Потім досяжність індексу текстів («Ручні задачі»), бо граф новий, і один-два пошуки на екрані.

**4. На сервері після ssh, того самого дня: зберегти дамп з повною точністю (пише, місця не додає).** Дамп перед деплоєм стирається через три деплої, а повної точності більше ніде немає. Жорстке посилання з іншою назвою ротація не чіпає. Очікується один рядок з файлом і числом посилань 2.
```bash
cd /var/www/projects/promo-match/backups && ln "$(ls -1t predeploy-*.dump | head -n 1)" full-vectors-20261228.dump && ls -l full-vectors-20261228.dump
```
Робити до наступного деплою: команда бере найновіший дамп. У ньому, як у кожному дампі, є логіни й журнал пошуків, тож коли пошук на нових векторах влаштував, файл видалити: `rm /var/www/projects/promo-match/backups/full-vectors-20261228.dump`.

Відкат коду: як завжди, попередній тег з `--skip-migrate` (розділ «Відкат»). Старий образ працює з новими колонками: pgvector сам приводить `vector` до `halfvec` при записі, а читання й раніше йшло через `halfvec` (перевірено 2026-12-28 записом фото, копії вектора й тексту). Повернути повну точність можна лише з дампа; пошуку вона не потрібна.

Міграція впала: усе лишилося, як було, пошук працює на старих таблицях; причина в `deploy.log` (`55P03` означає, що не дочекалась блокування). Далі за «Коли міграція впала» з назвою `20261228220000_embedding_halfvec`; обидва збої, на початку й перед самою заміною, відтворено локально. Крок обірвався за 30 хвилин: база могла докінчити сама. Спершу типи колонок (крок 1): `vector` і жодного активного запиту міграції означає `resolve --rolled-back`, `halfvec` означає `resolve --applied`, потім деплой знову.

## Розклад (крок 6)
| Що | Коли (час сервера, Europe/Kyiv) | Що робить |
|---|---|---|
| `nightly.sh` | щогодини о :17 (з 2026-12-07; до переходу нижче щодня 01:17) | імпорт постачальників за розкладом з їхніх карток: хто не на паузі, кому сьогоднішній день за Києвом стоїть у розкладі й чия година імпорту настала, а сьогодні з неї його ще не імпортували (рішення власника 2026-12-07; Makito, Macma й Easy Gifts на паузі з міграції `source_settings`, лише руками з `--only`; Macma й Easy Gifts знову за розкладом, коли адміністратор зняв паузу); конкуренти щодня з 01:17 за тим самим правилом; тримаючи `.deploy.lock`. Потім ембедінги нового без блокування, потім спільні категорії конкурентів (етап 8б, `competitor-categories`; без конкурентів у БД нічого не робить). Година, у яку нікого читати, закінчується після перевірки, без ембедінгів і категорій. Дні, годину й паузу міняє адміністратор на екрані, сервер і cron не міняються |
| `backup.sh dump` | щодня 05:23 | `pg_dump -Fc`, повне читання дампу (`pg_restore -f /dev/null`), ротація: 7 щоденних і 4 тижневі (жорсткі посилання, місце не подвоюють) |
| `backup.sh check` | 15-го о 06:47 | найновіший щоденний дамп у тимчасову базу без мережі, порівняння таблиць і рядків з живою, контейнер видаляється разом з томом |

- Година пропущена (`.nightly.lock` ще тримає попередній запуск, деплой тримав `.deploy.lock` понад годину, перехід на літній час прибрав годину 03): постачальника читає наступна година того самого дня за Києвом, а повтор години 03 при переході на зимовий час читає його один раз. Північ це межа: пропущена година 23 означає наступний день розкладу. Будь-який запуск з його години рахується, ручний `--only` і збійний теж: збійного постачальника наступні години не питають знову, лог пише збій лише в його годину. Зсув години вперед того самого дня (імпортовано о 01, нова година 14) дає ще один імпорт о 14:17. Дамп чекає `.deploy.lock` до 3 годин, тож не зустрічається з імпортом і деплоєм; постачальник з годиною 05 затримує дамп 05:23 на свій імпорт.
- Перший рядок імпорту щогодини: `schedule: day N, hour H in Europe/Kyiv, due …; left out <код> (paused | not today | not set up | later today | done today)`, конкуренти в тому самому рядку. Година без постачальників дає ще `nightly: nothing due this hour, done`, тож лог росте на 3-4 рядки щогодини. Рядки про конкурента, якого `.env` не називає, лише о 01:17. `nightly: image <TAG> has no hourly import schedule: it runs at 01:17 only` означає відкат на образ до 2026-12-07 (розділ «Відкат»).
- Подвійний запуск: `.nightly.lock` пропускає годину, якщо попередній запуск ще йде (наступна година доганяє); оренди в базі (`source.sync_lease_*` імпорту, `worker_lease` ембедінгів) не дають двом запускам одного постачальника, зокрема ручному й нічному. Кожна задача має таймаут (імпорт 3 год, ембедінги 6 год), після нього контейнер зупиняється.
- Збій конфігурації (`ConfigError`, наприклад зняли паузу з Macma без `MACMA_STOCK_URL` у `.env`) зупиняє весь імпорт ще до читання, запуску в базі немає, тож він повторюється щогодини: worker виходить з кодом 78, `nightly.sh` пише `FAILED: the import stopped on its configuration` і не запускає ембедінги цієї години. Виправити `.env` чи повернути паузу.
- Витрати: ембедінги платні, кожен запуск зупиняється перед викликом, що вивів би витрати за `EMBED_BUDGET_USD` (за прайсом). Запуск іде після кожної години з імпортом, тож доба коштує не більше цього ліміту на кожну окрему годину імпорту з карток (зараз 01:17 і, після переходу Macma й Easy Gifts, 07:17: до двох лімітів), місяць не більше 30 таких діб. Звичайно запуск без нових фото коштує нуль; великий залишок без векторів (новий постачальник) з'їдає ліміт у кожну таку годину. Орієнтир: Makito 2026-11-06 це $2,62 за 26 047 фото й 4606 текстів, тобто близько $0,10 на 1000 нових фото. Звичайна ніч з кількома сотнями нових фото коштує центи; новий постачальник рахується окремо з кошторисом `--dry-run` і OK власника.
- Помилки видно лише в логах (`nightly.log`, `backup.log`, `restore-check.log`) і коді виходу; дивитися їх руками командою кроку 6. Сигнал власнику (моніторинг) відкладено до кінця проєкту, рішення власника 2026-11-07.
- Журнал пошуків (docs/integrations.md, «Журнал пошуків») чистить сам застосунок кожні 6 год, рядка в cron для нього немає. Дампи мають журнал з текстами запитів і фото: видалений з бази пошук лишається в нічних дампах ще до 4 тижнів, у трьох дампах перед деплоєм до наступних трьох деплоїв, а кожен дамп росте на розмір журналу (100 пошуків з фото на добу дають 2-3 ГБ за 90 днів).
- Копії бекапу поза сервером немає: втрата сервера означає втрату дампів. Відкладено до кінця проєкту, рішення власника 2026-11-07: каталоги читаються з постачальників знову, локальна база на Mac є станом на 2026-11-07, втратилися б користувачі, оцінки й свої товари після переносу.

**1. На сервері після ssh: передумови (лише читає).** Очікується `flock`, `timeout`, часовий пояс, вільне місце, непорожній crontab (там рядки інших проєктів).
```bash
cd /var/www/projects/promo-match && command -v flock timeout; date +%Z; df -h . "$(docker info --format '{{.DockerRootDir}}')"; crontab -l | wc -l
```

**2. На сервері після ssh: нічний план у середовищі cron (лише читає постачальників і БД, без платних викликів).** `env -i` прибирає змінні сесії, як cron. Очікується план імпорту по постачальниках і кошторис ембедінгів, наприкінці `nightly: done`.
```bash
cd /var/www/projects/promo-match && env -i HOME="$HOME" PATH=/usr/bin:/bin SHELL=/bin/sh /var/www/projects/promo-match-deploy/nightly.sh --dry-run
```

**3. На сервері після ssh: перший дамп у середовищі cron (пише).** Очікується `scheduled-....dump, <N> bytes, <M> different dumps kept`.
```bash
cd /var/www/projects/promo-match && env -i HOME="$HOME" PATH=/usr/bin:/bin SHELL=/bin/sh /var/www/projects/promo-match-deploy/backup.sh dump
```

**4. На сервері після ssh: перевірка відновлення (пише лише тимчасовий контейнер).** Індекси HNSW будуються заново, це кілька хвилин. Очікується `restores: <N> tables`, після неї немає контейнера `promo-match-restore-check`.
```bash
cd /var/www/projects/promo-match && /var/www/projects/promo-match-deploy/backup.sh check && docker ps -a --filter name=promo-match-restore-check --format '{{.Names}}'
```

**5. На сервері після ssh: розклад (пише crontab).** Лише додає блок між маркерами: crontab спільний з іншими проєктами, тож рядків `PATH=`, `TZ=`, `MAILTO=` у блоці немає. Спершу зберігає поточний crontab, тому, якщо `crontab -l` не спрацював, нічого не перезаписується. Очікується перше число, потім воно ж плюс 5, потім 5.
```bash
cd /var/www/projects/promo-match-deploy && crontab -l > crontab-before-promo-match.txt && { cat crontab-before-promo-match.txt; printf '%s\n' '# promo-match: begin' '17 * * * * umask 077; /var/www/projects/promo-match-deploy/nightly.sh >>/var/www/projects/promo-match/nightly.log 2>&1' '23 5 * * * umask 077; /var/www/projects/promo-match-deploy/backup.sh dump >>/var/www/projects/promo-match/backup.log 2>&1' '47 6 15 * * umask 077; /var/www/projects/promo-match-deploy/backup.sh check >>/var/www/projects/promo-match/restore-check.log 2>&1' '# promo-match: end'; } | crontab - && wc -l < crontab-before-promo-match.txt && crontab -l | wc -l && crontab -l | grep -c 'promo-match'
```

**6. На сервері після ssh: перша ніч (лише читає).** Наступного ранку. Очікується `nightly: done` і свіжий рядок дампу.
```bash
cd /var/www/projects/promo-match && tail -n 20 nightly.log && tail -n 3 backup.log
```

### Перехід на щогодинний запуск (2026-12-07, один раз)
Рішення власника 2026-12-07: час імпорту в картці постачальника, cron щогодини. Порядок важливий: реліз, потім новий `nightly.sh`, потім crontab, потім години в картках. Щогодинний crontab зі старим `nightly.sh` і новим образом пише `import failed, exit 75` щогодини; новий `nightly.sh` з образом без мітки `promo-match.import-schedule=hourly` запускає імпорт лише о 01:17. Година в картці понад 01, поки crontab ще нічний, ніколи не настане. `<TAG>` і `<COMMIT>` це реліз з цією зміною.

**1. На Mac: хеш `nightly.sh` релізу (лише читає).** Він буде `<HASH_NIGHTLY>`.
```bash
cd ~/WebstormProjects/promo_match && git show <COMMIT>:deploy/nightly.sh | shasum -a 256 | cut -d' ' -f1
```

**2. На сервері після ssh: мітка образу й новий `nightly.sh` (пише лише `nightly.sh`).** Як крок 6 першого налаштування, лише для одного файла. Очікується `hourly`, `nightly.sh.new: OK` і файл `-rwxr-x---`; без `OK` нічого не встановлюється. Не під час запуску `nightly.sh` (`pgrep -f nightly.sh` порожній).
```bash
cd /var/www/projects/promo-match-deploy && docker image inspect --format '{{ index .Config.Labels "promo-match.import-schedule" }}' ghcr.io/vasulenkoillia/promo-match:<TAG> && C=$(docker create ghcr.io/vasulenkoillia/promo-match:<TAG>) && docker cp -q "$C:/app/deploy/nightly.sh" nightly.sh.new; docker rm "$C" >/dev/null; chmod 600 nightly.sh.new && echo '<HASH_NIGHTLY>  nightly.sh.new' | sha256sum -c - && chmod 750 nightly.sh.new && mv -f nightly.sh.new nightly.sh && ls -l nightly.sh
```

**3. На сервері після ssh: план цієї години в середовищі cron (лише читає постачальників і БД, без платних викликів).** Очікується `schedule: day N, hour H in Europe/Kyiv, due …; left out …` і в кінці `nightly: done`. Не о 01:00-03:59 і не під час деплою.
```bash
cd /var/www/projects/promo-match && env -i HOME="$HOME" PATH=/usr/bin:/bin SHELL=/bin/sh /var/www/projects/promo-match-deploy/nightly.sh --dry-run 2>&1 | grep -E 'schedule:|nightly:'
```

**4. На сервері після ssh: crontab щогодини (пише crontab).** Міняє лише рядок `nightly.sh` нашого блоку й спершу зберігає поточний crontab, тож, якщо `crontab -l` не спрацював, нічого не перезаписується. Очікується `1`, потім `2` (рядок прибрано й додано).
```bash
cd /var/www/projects/promo-match-deploy && crontab -l > crontab-before-hourly.txt && sed 's#^17 1 \* \* \* umask 077; /var/www/projects/promo-match-deploy/nightly.sh #17 * * * * umask 077; /var/www/projects/promo-match-deploy/nightly.sh #' crontab-before-hourly.txt | crontab - && crontab -l | grep -c '^17 \* \* \* \* umask 077; /var/www/projects/promo-match-deploy/nightly.sh ' && crontab -l | diff crontab-before-hourly.txt - | grep -c '^[<>]'
```

**5. На сервері після ssh: наступна година (лише читає).** Після найближчих :17. Очікується рядок `schedule: … hour H …` і `nightly: nothing due this hour, done` (чи імпорт, якщо чиясь година настала).
```bash
cd /var/www/projects/promo-match && tail -n 8 nightly.log
```

**6. Години в картках.** Лише після кроку 4: на екрані адміністратор, «Постачальники», картка, «Оновлення й нюанси», «Час імпорту», «Зберегти». Macma й Easy Gifts 07:17 (файли близько 05:37 за Києвом), після змінних залишків з «Ручних задач».

**Повернути один нічний запуск.** На сервері після ssh (пише crontab), зворотна заміна. Очікується `1`. Години в картках понад 01 тоді не настають.
```bash
crontab -l | sed 's#^17 \* \* \* \* umask 077; /var/www/projects/promo-match-deploy/nightly.sh #17 1 * * * umask 077; /var/www/projects/promo-match-deploy/nightly.sh #' | crontab - && crontab -l | grep -c '^17 1 \* \* \* umask 077; /var/www/projects/promo-match-deploy/nightly.sh '
```

**Прибрати розклад.** На сервері після ssh (пише crontab), лише наш блок. Очікується число рядків без нього.
```bash
crontab -l | sed '/# promo-match: begin/,/# promo-match: end/d' | crontab - && crontab -l | wc -l
```

## Ручні задачі
Та сама функція `pm` (розділ «Теки на сервері»). Не запускати під час деплою: міграції чекали б транзакцій імпорту, а пошук тим часом стоїть.
- План імпорту без запису: `pm run --rm --no-deps -e WORKER=import worker node dist/main.js --dry-run`. Імпорт: та сама команда без `--dry-run`; один постачальник `--only axpol` тощо. Постачальник на паузі в картці (з 2026-11-29 там Makito, Macma й Easy Gifts, дві останні до зняття паузи нижче) іде лише так: `--only makito`; Macma й Easy Gifts по одному, `--only macma`, потім `--only easygifts` (адреси фідів у `.env`, docs/integrations.md, «Macma і Easy Gifts»). `--only` не дивиться ні на паузу, ні на день. Без `--only` перший рядок логу називає день за Києвом, кого читаємо й кого пропущено з причиною.
- Anda Present (docs/integrations.md, «Anda Present XML»): реліз з адаптером читає Anda щоночі разом з іншими, тож `ANDA_FEED_TOKEN` має бути в `.env` до цього релізу. Без нього worker імпорту зупиняється з `ConfigError` ще до читання, і нічний імпорт не проходить для жодного постачальника. `ANDA_FEED_DIR` на сервері не ставити: worker його відмовляє. Порядок після релізу, по кроку: доступ `--only anda --probe` (один GET `categories/en`, очікується `the feeds answer this IP`), план `--only anda --dry-run`, імпорт `--only anda`, спільні категорії (`WORKER=categories` з `--dry-run`, потім запис: деплой релізу ще не мав рядка Anda в базі й пропустив її шляхи з `WARNING anda: no such source in the database`), кошторис ембедінгів `--only anda --dry-run`. Нічний ліміт ембедінгів бере близько 5000 нових фото за ніч, тож 24 450 фото Anda (кошторис локально 2026-11-09: gemini близько $2,99) без окремого запуску доїдуть за 5-6 ночей; разовий запуск з `-e EMBED_BUDGET_USD=<сума>` лише з OK власника на суму.
**Додати токен Anda в `.env` сервера (пише), якщо його ще немає.** Значення вставляється без показу. Очікується `added` чи `already set`.
```bash
cd /var/www/projects/promo-match && umask 077 && if grep -q '^ANDA_FEED_TOKEN=' .env; then echo 'already set'; else printf 'ANDA_FEED_TOKEN: '; IFS= read -rs V; echo; [ -n "$V" ] && printf 'ANDA_FEED_TOKEN=%s\n' "$V" >> .env && echo added; unset V; fi
```
- PF Concept (docs/integrations.md, «PF Concept XML», з 2026-12-10): нічний імпорт будує лише тих, хто за розкладом, а PF Concept до збереження картки «not set up», тож реліз без змінних нічого не ламає; `--only pfconcept` без них зупиняється `ConfigError`. Порядок, по кроку: три змінні (команда нижче; адреси з листа PF Concept, `http://` підходить), реліз, доступ `--only pfconcept --probe` (один GET фіду нанесення, очікується `the token feeds answer`), план `--only pfconcept --dry-run` (очікується близько 2075 моделей, 17 934 варіанти, 46 743 фото, 134 072 ціни), імпорт `--only pfconcept`, спільні категорії (`WORKER=categories` з `--dry-run`, потім запис: 113 нових шляхів `pfconcept`), розклад на екрані (адміністратор: «Постачальники», PF Concept, «Оновлення й нюанси», дні й час імпорту, «Зберегти»; фід товарів оновлюється близько 03:06 за Києвом, залишки двічі на день, одне з оновлень близько 13:49, ціни в суботу), кошторис ембедінгів `--only pfconcept --dry-run` (локально 2026-12-10 gemini $5,68 за 46 743 фото); нічний ліміт ембедінгів бере близько 5000 нових фото за ніч, разовий запуск з `-e EMBED_BUDGET_USD=<сума>` лише з OK власника на суму. Перестворювати app після змінних не треба: їх читає лише worker, а він бере `.env` на кожному `pm run`. Пройдено на проді 2026-12-10 (числа в docs/integrations.md, «PF Concept XML»): імпорт sync_run 560560, 113 шляхів категорій, картка щодня 07:17, кошторис $5,68; разовий запуск ембедінгів з лімітом $6 за OK власника (sync_run 560561, $5,68), як «Етап 4» крок 4, але з `--name promo-match-embed-pfconcept`, `-e EMBED_BUDGET_USD=6`, `--only pfconcept` і логом `embed-pfconcept.log`.
**Додати адреси фідів PF Concept у `.env` сервера (пише), яких ще немає.** Значення вставляється без показу. Очікується `added` чи `already set` для кожної.
```bash
cd /var/www/projects/promo-match && umask 077 && for k in PFCONCEPT_PRICE_FEED_URL PFCONCEPT_PRINTPRICE_FEED_URL PFCONCEPT_STOCK_FEED_URL; do if grep -q "^$k=" .env; then echo "$k already set"; else printf '%s: ' "$k"; IFS= read -rs V; echo; [ -n "$V" ] && printf '%s=%s\n' "$k" "$V" >> .env && echo "$k added"; unset V; fi; done
```
- Stricker (docs/integrations.md, «Stricker Webservice», з 2026-12-21): як PF Concept, до збереження картки «not set up», тож реліз без змінної нічого не ламає; `--only stricker` без неї зупиняється `ConfigError`. На ключ 22 запити на добу на набір даних, спільні з локальними запусками: кожен `--dry-run` чи імпорт бере 2 з `products`, 2 з `optionals` і 1 з `stocks`, `--probe` 1 з `producttypes`; лічильники скидаються о 00:00 UTC. Порядок, по кроку: змінна (команда нижче, той самий ключ, що в локальному `.env`), реліз, доступ `--only stricker --probe` (очікується `19 categories, the key answers`), план `--only stricker --dry-run` (очікується близько 1564 моделей, 10 739 варіантів, 17 351 фото, 52 966 цін), імпорт `--only stricker`, спільні категорії (`WORKER=categories` з `--dry-run`, потім запис: 132 нові шляхи `stricker`), розклад на екрані (адміністратор: «Постачальники», Stricker, «Оновлення й нюанси», дні й час імпорту, «Зберегти»), кошторис ембедінгів `--only stricker --dry-run` (локально 2026-12-21 gemini $2,13 за 17 351 фото й 1564 тексти); разовий запуск ембедінгів з `-e EMBED_BUDGET_USD=<сума>` лише з OK власника на суму. Перестворювати app після змінної не треба: її читає лише worker. Рядок `STRICKER_ACCESS_KEY=` без значення команда не вважає заданим; якщо він є, спершу прибрати його. Пройдено на проді 2026-12-21 (числа в docs/integrations.md, «Stricker Webservice»): `--probe` 19 розділів, план і імпорт sync_run 560870 збіглися з локальними, 132 шляхи категорій, картка щодня 07:17; разовий запуск ембедінгів з лімітом $3 за OK власника (sync_run 560871, $1,98 за прайсом), як «Етап 4» крок 4, але з `--name promo-match-embed-stricker`, `-e EMBED_BUDGET_USD=3`, `--only stricker` і логом `embed-stricker.log`.
**Додати ключ Stricker у `.env` сервера (пише), якщо його ще немає.** Значення вставляється без показу. Очікується `added` чи `already set`.
```bash
cd /var/www/projects/promo-match && umask 077 && if grep -q '^STRICKER_ACCESS_KEY=.' .env; then echo 'already set'; else printf 'STRICKER_ACCESS_KEY: '; IFS= read -rs V; echo; [ -n "$V" ] && printf 'STRICKER_ACCESS_KEY=%s\n' "$V" >> .env && echo added; unset V; fi
```
- Залишки Macma й Easy Gifts (docs/integrations.md, «Macma і Easy Gifts», рішення власника 2026-12-07): реліз з ними читає й файл залишків кожного бренду, тож `MACMA_STOCK_URL` і `EASYGIFTS_STOCK_URL` мають бути в `.env` до зняття паузи (адреси як у фідів каталогу, файл `stock.xml` у тій самій теці). Поки обидва на паузі, нічний імпорт їх не будує і без змінних не зупиняється. Порядок, по кроку: змінні (команда нижче), реліз, план `--dry-run --only macma` (у звіті `STOCK_MACMA` близько 3830 записів, рядок `stock` з новими), імпорт `--only macma`, те саме для `--only easygifts`; потім на екрані адміністратор: «Постачальники», Macma, «Оновлення й нюанси»: вимкнути «Пауза оновлень», у «Дні імпорту» усі сім днів, «Час імпорту» 07:17 (після переходу на щогодинний запуск, розділ «Розклад»; файли перебудовуються близько 05:37 за Києвом), «Зберегти»; те саме для Easy Gifts. Без ручного імпорту залишки з'являться після першого імпорту без паузи.
**Додати адреси залишків Macma й Easy Gifts у `.env` сервера (пише), яких ще немає.** Значення вставляється без показу. Очікується `added` чи `already set` для кожної.
```bash
cd /var/www/projects/promo-match && umask 077 && for k in MACMA_STOCK_URL EASYGIFTS_STOCK_URL; do if grep -q "^$k=" .env; then echo "$k already set"; else printf '%s: ' "$k"; IFS= read -rs V; echo; [ -n "$V" ] && printf '%s=%s\n' "$k" "$V" >> .env && echo "$k added"; unset V; fi; done
```
- Фото Easy Gifts із сервера бренду (docs/integrations.md, «Macma і Easy Gifts», рішення власника 2026-12-09): реліз з ними бере фото, яких немає в архіві, лише коли в `.env` є `EASYGIFTS_IMAGES_URL`; без неї все як раніше. Змінну додати до релізу чи після нього, потім перестворити app (`pm up -d --no-deps --wait app`, compose бачить зміну `.env`), worker бере `.env` на кожному запуску. Перший імпорт Easy Gifts після цього додасть близько 940 фото, а нічні ембедінги порахують їх у межах `EMBED_BUDGET_USD` (2026-11-05 Easy Gifts коштував близько $0,12 за 1000 фото). Лог app після старту не має рядка `Easy Gifts image server off`.
**Додати адресу сервера фото Easy Gifts у `.env` сервера (пише), якщо її ще немає.** Значення `https://<логін>:<пароль>@interface.easygifts.de/images/` вставляється без показу. Очікується `added` чи `already set`.
```bash
cd /var/www/projects/promo-match && umask 077 && if grep -q '^EASYGIFTS_IMAGES_URL=' .env; then echo 'already set'; else printf 'EASYGIFTS_IMAGES_URL: '; IFS= read -rs V; echo; [ -n "$V" ] && printf 'EASYGIFTS_IMAGES_URL=%s\n' "$V" >> .env && echo added; unset V; fi
```
- Axpol з німецького сайту в EUR (docs/decisions.md, 2026-11-19): після деплою цього релізу нічний імпорт Axpol зупиняється на захисті від масової деактивації (асортимент менший), тож разово по кроку: `--dry-run --only axpol` (неактивними лише ціни випалих варіантів, дві на кожен), потім `--only axpol --allow-mass-deactivation`, далі спільні категорії й ембедінги з `--dry-run`. Не під час нічного запуску.
- Ціна Axpol мінус 25% і позначки акцій (docs/decisions.md, 2026-11-19, міграція `variant_offer`): ручного кроку немає, перший нічний імпорт після деплою змінює ціни `net` без позначки `FinalNetPrice = 1` і позначає неактивними всі ціни `final` Axpol (локально 5497 і 564 з 12 686 цін, 4%, нижче межі захисту 20%). Перевірити заздалегідь можна `--dry-run --only axpol`: у рядку `prices` колонка `missing` дорівнює кількості цін `final` Axpol, `changed` числу варіантів з `FinalNetPrice = 0`.
- Захист залишків (docs/integrations.md, «Імпорт каталогів», реліз зміцнення 2026-11-24): ручного кроку немає. Нічний імпорт, який позначив би застарілими понад 20% свіжих залишків постачальника, тепер зупиняється до запису, як для моделей і цін (на копії проду так зупинився б Makito 2026-11-20: 16 781 → 8003). Коли зупиниться: `--dry-run --only <код>`, у рядку `stock` видно, скільки губиться; якщо постачальник і справді віддав менше, то `--only <код> --allow-mass-deactivation`. Не під час нічного запуску. Перший імпорт після релізу один раз перепише рядки залишків з кількома поставками Blue Collection й Inspirion (поставки тепер у порядку дат, хеш рядка інший): у звіті це `changed` у рядку `stock`, так і має бути.
- Ембедінги: `pm run --rm --no-deps -e WORKER=embed worker node dist/main.js --dry-run` друкує кошторис без викликів; запуск без `--dry-run` лише з OK власника на суму. Один запуск на сервер: два разом на слабкому каналі ловлять таймаути. Той самий запуск робить зменшені копії фото в томі `photo-store` (docs/integrations.md, «Сховище зменшених фото»); у звіті `reduced copies stored …` і в підсумку `reduced copies …, to make …`.
- Спільні категорії: `pm run --rm --no-deps -e WORKER=categories worker node dist/main.js --dry-run`, запис без `--dry-run`; план, що прибирає понад 20%, свідомо: `--allow-mass-removal`. Деплой робить це сам після міграцій.
- Користувачі: `pm run --rm --no-deps -e WORKER=users worker node dist/main.js <add|password|disable|enable|list> ...` (docs/integrations.md, «Логін»). `password` і `disable` закривають усі сесії й гасять посилання скидання; `password <LOGIN>` вертає вхід, коли адмін один і забув пароль.
- Стан і логи (лише читає): `pm ps`, `pm logs --tail 100 app`.
- Витрати AI за прайсом і з націнкою (лише читає, docs/integrations.md, «Витрати AI»): `pm run --rm --no-deps -e WORKER=costs-report worker node dist/main.js` за поточний місяць, `--from 2026-12-01 --to 2027-01-01` за інший період (дні за Києвом). Коефіцієнт `AI_COST_MARKUP` у `.env` сервера, без нього 3; зміна діє після перезапуску застосунку і з наступної дії, минулих сум не міняє.
- Оплати клієнта за AI (пише, docs/integrations.md, «Витрати AI»): `pm run --rm --no-deps -e WORKER=costs-payments worker node dist/main.js add <USD> --on <YYYY-MM-DD>` вносить оплату, як у рахунку (`20` чи `20.50`, день за Києвом, не пізніше сьогодні); `list` показує оплати з номерами, `remove <ID>` видаляє помилкову. Кожна команда закінчується рядком `account of all time: costs …, paid …, due …` (чи `overpaid …`). Та сама оплата того ж дня вдруге зупиняється; справді другу таку додає `--again`. Після релізу з оплатами (міграція `ai_cost_payment`) картка «Усього за весь час» показує весь борг з жовтня 2026, тож уже отримані оплати внести одразу після деплою.
- Журнал пошуків (лише читає): чистка й збої запису в лозі, `pm logs --since 7h app | grep 'search journal'` (через хвилину після старту й кожні 6 год рядок `searches past their days deleted`; `the search was not written` це втрачений рядок журналу, пошук при цьому відповів). Розмір: `pm exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT count(*), pg_size_pretty(pg_total_relation_size('"'"'search_journal'"'"')) FROM search_journal"'`.
- Ціни конкурента на запит (лише читає): `pm logs --since 24h app | grep 'competitor prices'`; значення рядків у docs/integrations.md, «Збір цін на запит».
- Досяжність індексу текстів (docs/integrations.md, «Пошук»): модель, до якої граф HNSW не веде, не потрапляє в список текстів жодного пошуку без фільтра. Перевіряти після деплою міграції `text_index_rebuild`, після великого запуску ембедінгів (перші вектори конкурента) і коли модель з точною назвою в запиті не знаходиться. Прод 2026-12-08 до міграції: 18 недосяжних, серед них Anda AP781260.

**На сервері після ssh: недосяжні моделі індексу текстів (лише читає).** Кожна активна модель шукає себе своїм вектором через індекс, як пошук (`ef_search` 100). Очікується рядок `vectors | unreachable | examples` за 15-30 с; `unreachable` 0 чи кілька моделей з однаковими текстами (Makito з однаковим описом) нормальні.
```bash
cd /var/www/projects/promo-match && pm exec -T -e PGOPTIONS='-c default_transaction_read_only=on' db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -q' <<'SQL'
BEGIN;
SET LOCAL max_parallel_workers_per_gather = 0;
SET LOCAL hnsw.iterative_scan = 'relaxed_order';
SET LOCAL enable_sort = off;
SET LOCAL hnsw.ef_search = 100;
SELECT count(*) AS vectors, count(*) FILTER (WHERE NOT found) AS unreachable,
  array_to_string((array_agg(label ORDER BY label) FILTER (WHERE NOT found))[1:10], ', ') AS examples
FROM (SELECT s.code || ' ' || m.code AS label,
    EXISTS (SELECT 1 FROM (SELECT x.model_id FROM text_embedding x WHERE x.embedding_model = 'gemini-embedding-2/1536'
      ORDER BY (x.embedding::halfvec(1536)) <=> (t.embedding::halfvec(1536)) LIMIT 10) n WHERE n.model_id = t.model_id) AS found
  FROM text_embedding t JOIN product_model m ON m.id = t.model_id JOIN source s ON s.id = m.source_id
  WHERE t.embedding_model = 'gemini-embedding-2/1536' AND m.is_active) r;
ROLLBACK;
SQL
```
**Якщо серед недосяжних є моделі з різними текстами: перебудова індексу текстів (пише лише індекс).** Не під час деплою. Старий індекс служить пошуку, доки новий не готовий; кожна побудова дає свій граф, тож після неї знову перевірка вище. Очікується `REINDEX` за хвилину-дві.
```bash
cd /var/www/projects/promo-match && pm exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -v ON_ERROR_STOP=1 -c "REINDEX INDEX CONCURRENTLY text_embedding_gemini_1536_hnsw"'
```

## Етап 4 «Фото» (разово після деплою)
Реліз з томом `photo-store` (рішення власника 2026-11-24): вектор отримує кожне активне фото, а екран бере зменшені копії з нашого сервера. Кошторис на копії проду від 2026-11-23: 75 314 фото без вектора, $9,03 за прайсом; ліміт разового запуску $12 погодив власник. Кроки по одному, кожен після результату попереднього.

**1. Деплой.** Реліз міняє `docker-compose.yml` (том `photo-store`: `app` лише читає, `worker` пише; `PHOTO_STORE_DIR`), тож деплой зупиниться з `... is not approved`: розділ «Зміна `docker-compose.yml` або `deploy.sh`». Міграція `photo_thumb` додає nullable-колонку без DEFAULT, `photo` блокується на мить.

**2. На сервері після ssh: том є, застосунок його бачить (лише читає).** Спершу функція `pm` (розділ «Теки на сервері»). Очікується `promo-match_photo-store` і тека, власник `node`.
```bash
cd /var/www/projects/promo-match && docker volume ls --filter name=promo-match_photo-store --format '{{.Name}}' && pm exec -T app ls -ld /app/data/photo-store
```

**3. На сервері після ssh: кошторис (лише читає БД, том і по 8 фото постачальника, без платних викликів).** Очікується по кожному постачальнику `reduced copies in /app/data/photo-store: 0 of 0 marked are there, 0 lost`, `photos …: ready …, pending …; reduced copies 0, to make …` і `estimate $…`; разом близько $9. Сума понад $12: зупинитись і спитати власника.
```bash
cd /var/www/projects/promo-match && pm run --rm --no-deps -e WORKER=embed worker node dist/main.js --dry-run 2>&1 | grep -E 'reduced copies in|photos [0-9]+:|estimate|FAIL'
```

**4. На сервері після ssh: разовий запуск (пише, платний, ліміт $12).** Іде у фоні й не залежить від ssh; лог `embed-backfill.log`. Сотні тисяч завантажень займають години, тож краще почати зранку після нічного імпорту: нічний запуск ембедінгів того постачальника, якого тримає цей, пропуститься з помилкою оренди. Очікується номер фонової задачі, далі рядки в лозі (крок 5).
```bash
cd /var/www/projects/promo-match && umask 077 && IMAGE_TAG=$(cat current_tag) setsid nohup docker compose --project-name promo-match --env-file .env -f release/docker-compose.yml run --rm --no-deps -T --name promo-match-embed-backfill -e WORKER=embed -e EMBED_BUDGET_USD=12 worker node dist/main.js </dev/null >>embed-backfill.log 2>&1 &
```

**5. На сервері після ssh: хід запуску (лише читає).** По кожному постачальнику `photos: embedded …; reduced copies stored …`, `spent $…` і `done`; коли контейнера вже немає, запуск закінчився. `FAIL … pending` з підказкою запустити ще раз означає фото, які CDN відклав: повторити крок 4.
```bash
cd /var/www/projects/promo-match && tail -n 30 embed-backfill.log && docker ps --filter name=promo-match-embed-backfill --format '{{.Status}}' && pm exec -T app du -sh /app/data/photo-store
```

**Зупинити запуск (пише).** SIGTERM: запуск дописує вектори, за які вже заплачено, і виходить; решта доїде наступним запуском.
```bash
docker stop promo-match-embed-backfill
```

- Поки разового запуску не було, нічний із лімітом $0,50 вичерпує його на першому ж постачальнику (Axpol, близько 4000 нових фото), і `nightly.log` показує `embeddings failed`: ліміт зупиняє весь запуск, копії інших постачальників чекають.
- Після нього нова модель каталогу отримує вектори всіх своїх фото (близько 11 на модель проти 3), тож звичайна ніч дорожча в кілька разів, але це центи: близько $0,12 на 1000 нових фото.
- Відкат на реліз без тому: колонка й том лишаються, старий екран бере фото постачальників, як раніше.
- Екран «Постачальники» з цього релізу рахує «Фото готові» від усіх фото каталогу, тож до кінця кроку 4 там видно близько 61% замість майже 100%.
- `reduced photo copy missing` у лозі `app` (`pm logs --since 1h app | grep -c 'reduced photo copy missing'`) означає позначку без файлу: застосунок не бачить тому або файли втрачено. Наступний запуск ембедінгів знімає такі позначки й робить копії знову; сухий прогін кроку 3 показує їх як `lost`.
- Досвід запуску 2026-11-28/29:
  - **Збій Gemini зупиняє весь запуск.** Відповідь Gemini 429 «Resource exhausted» зупинила спільний запуск на Makito, а решта постачальників чекала. Збій був тимчасовим, наступний запуск ішов далі.
  - **Решту краще запускати по одному постачальнику.** Та сама команда кроку 4 з `--only <код>` і своїм лімітом, наприклад `-e EMBED_BUDGET_USD=3 … --only anda`. Makito ставити останнім.
  - **Makito іде повільно.** Його фото йдуть через клієнт з токеном і лімітом запитів Makito, близько 25 на хвилину, тож його копії займають години. Нічний запуск з таймаутом 6 год закінчується на Makito з `exit 124`, коли там багато фото чекають, і це не шкодить.
  - **GIF не підтримується.** Фото Blue Collection у GIF стають `failed` з «not a JPEG or PNG», бо підтримуються лише JPEG, PNG і, з 2026-12-29, WebP.
  - **Деплой можна робити під час разового запуску.** `deploy.sh` перестворює лише `app`, а разовий контейнер працює далі на своєму образі, бо `image rm` не видаляє образ, на якому працює контейнер. Залишки недописаних файлів новий запуск прибирає лише старші за годину.
- Після кроку 4 перевірити, що пошук з фільтром одного постачальника (Blue Collection, Easy Gifts) дає повні списки: межа скану індексу піднята до 40 000 (docs/integrations.md, «Пошук»).

## Конкуренти (етап 8а)
- Після деплою етапу 8а нічний імпорт пише `competitors: SCRAPER_API_URL is not set, none read` і конкурентів не читає: сервісу збору на сервері ще немає. Таблиця `competitor_match` лишається порожньою, каталог в області «Конкуренти» порожній.
- Коли сервіс збору доступний з сервера: у `.env` сервера `SCRAPER_API_URL` (https-адреса без шляху), `SCRAPER_API_KEY` (через `read -rs`), `COMPETITOR_A_SOURCE` і `COMPETITOR_A_NAME`, так само для інших конкурентів (`.env.example`); назви конкурентів лише там, не в репо. Покроково розділ «Конкуренти на проді». Перевірка без запису: `pm run --rm --no-deps -e WORKER=import worker node dist/main.js --only competitor-a --probe` (стан джерел сервісу), потім та сама команда з `--dry-run` замість `--probe` (план), потім нічний запуск або `--only competitor-a`.
- Перший імпорт конкурента пише близько 20 тис. моделей і 160 тис. адрес фото на двох конкурентах (локально 2026-11-30, 8 і 12 с читання) і зіставляє їх з постачальниками.

## Конкуренти (етап 8б)
- `nightly.sh` змінено (крок `competitor-categories` після ембедінгів): реліз його не ставить, повторити крок 6 «Першого налаштування» з новим хешем. Без цього сервер працює як раніше, лише без категорій конкурентів.
- Міграції: `competitor_search` (`lock_timeout` 5 с): новий тип `category_method` і дві порожні таблиці (`text_translation`, `model_category` з ключами на `product_model` і `category`) блокують ці таблиці на мить. `reset_lock_timeout` повертає сесії міграцій типовий `lock_timeout`, щоб наступні дві не обмежувались 5 с попередніх. `code_index_model` і `code_index_variant`: `CREATE INDEX CONCURRENTLY` на `lower(code)` моделей і `lower(sku)` варіантів, по одному на файл, запис не блокують, але чекають транзакцій, що почались раніше (нічний імпорт); локально секунди. Що робити з INVALID індексом: «Коли міграція впала». Відкат образу таблиці й індекси лишає, старий код їх не читає; він не розрізняє `source.kind` у пошуку, тож те саме застереження, що в 8а.
- Змінні в `.env` сервера, коли конкуренти там з'являться (`.env.example`): `COMPETITOR_A_PHOTO_HOSTS` і `COMPETITOR_B_PHOTO_HOSTS` (хости фото; без них ембедінги конкурента роблять текстові вектори, а фото лишають на потім з рядком у лозі), `TRANSLATE_BUDGET_USD` (ліміт перекладу на нічний запуск; порожній: без нових викликів), `COMPETITOR_A_NIGHTLY_EMBED` і `COMPETITOR_B_NIGHTLY_EMBED` (`on`: нічні ембедінги беруть конкурента; без нього лише `--only`, рішення 2026-12-01). Платний перший запуск перекладу й векторів конкурентів лише з кошторисом і OK власника (docs/decisions.md 2026-11-30).
- Новий конкурент при ввімкненому нічному перекладі: щойно в `.env` сервера з'явиться `COMPETITOR_<X>_SOURCE`, найближчий щогодинний запуск о :17 (не чекаючи ночі, коли сьогодні цього сайту ще не імпортували) почне перекладати його тексти в межах `TRANSLATE_BUDGET_USD` (спільний ліміт усіх конкурентів). Так 2026-12-29 `competitor-f` імпортувався сам о 23:17. Тож змінну ставити лише після «так» власника на кошторис перекладу цього сайту. Кошторис без запису: імпорт з `--only <COMPETITOR> --dry-run`, рядок `texts to translate, up to $…`.
- Ціни на запит нового конкурента (з 2026-12-29): `app` читає `COMPETITOR_<X>_SOURCE` на старті, тож кнопка в картці з'явиться, коли `app` перестворено після запису змінної (наступний деплой або `pm up -d --no-deps --wait app`). Старт називає ввімкнених: `pm logs --since 1h app | grep 'competitor prices on request'`. Відкат на образ до цієї зміни: спершу дочекатись кінця відкритих замовлень (`SELECT count(*) FROM competitor_price_order WHERE finished_at IS NULL` дає 0), бо старий код вважає кожне замовлення замовленням `competitor-a`.
- Міграція `match_by_ean` (2026-12-28): одне нове значення переліку `match_method`, таблиць не блокує. Відкат образу значення лишає: старіший код пар методу `ean` не видаляє й показує їх як решту.
- Перевірки без запису: `pm run --rm --no-deps -e WORKER=embed worker node dist/main.js --only competitor-a --dry-run` (скільки фото й текстів і ціна), `-e WORKER=competitor-categories ... --dry-run` (план і замір), `-e WORKER=competitor-photo-match ...` (замір «той самий товар», лише після векторів). Після першого запуску векторів конкурентів переміряти плани пошуку з `scope` (docs/integrations.md, «Етап 8б»).
- Повний перший запуск (досвід тестової вибірки 2026-12-01, docs/integrations.md «Етап 8б»): переклад у першому імпорті з `TRANSLATE_BUDGET_USD` 4 (верхня оцінка обох $3,6, фактично близько $2,5); вектори по одному конкуренту з `--only` і своїм `EMBED_BUDGET_USD` (a 7, b 8; прогноз фото близько $5,8 і $6,8), близько 2 год на кожного. Текстові вектори йдуть у тому самому запуску, коли переклад уже є. Після обох: `competitor-photo-match` (числа власнику), план і замір `competitor-categories --dry-run`.

## Налаштування конкурентів у базі
З релізу з міграцією `competitor_settings` джерело, адреси фото, нічний імпорт і нічні вектори кожного конкурента живуть у базі, назва в `source.name` (docs/integrations.md, «Налаштування конкурента»). Конкурент без рядка в `competitor_settings` далі працює з `.env`, тож сам деплой нічого не змінює. Функції `pm` і `pmset`: розділ «Конкуренти на проді».

Перенесення з `.env`, один раз, не під час нічного запуску й деплою. `.env` не чіпати до релізу, що прибере цю гілку: на ньому тримається відкат.

**1. На сервері після ssh: план перенесення (лише читає).** Рядок на кожен сайт: назва, джерело, адреси фото, нічний імпорт і вектори `on` чи `off`, як зараз у `.env`. Наприкінці `dry run, nothing written: <N> to carry over`. Помилка в значенні називає сайт і зупиняє все до запису.
```bash
pm run --rm --no-deps -e WORKER=competitor-settings worker node dist/main.js from-env --dry-run
```

**2. На сервері після ssh: перенесення (пише `competitor_settings` і назви в `source`).** Ті самі рядки й `carried over <N>`. Нічого не вмикає; повторний запуск перенесених не чіпає.
```bash
pm run --rm --no-deps -e WORKER=competitor-settings worker node dist/main.js from-env
```

**3. На сервері після ssh: звірка (лише читає).** У кожного перенесеного сайту `(database)`. Потім у браузері «Постачальники і конкуренти», вкладка «Конкуренти»: ті самі перемикачі. Перестворювати `app` не треба.
```bash
pm run --rm --no-deps -e WORKER=competitor-settings worker node dist/main.js list
```

**4. На сервері після ssh: наступного ранку (лише читає).** Імпорт увімкнених сайтів, у вимкнених рядок `its nightly import is off, not read without --only <COMPETITOR>`, наприкінці `nightly: done`.
```bash
cd /var/www/projects/promo-match && grep -E 'competitor-|schedule:|nightly:' nightly.log | tail -n 60
```

Після перенесення:
- Зміна `COMPETITOR_<X>_*` у `.env` на перенесений сайт не діє, так само `-e COMPETITOR_<X>_SOURCE=…` у разовій команді. Назва й перемикачі на екрані, джерело й адреси фото командою (лише названі поля; зміна джерела вимикає обидва перемикачі): `pm run --rm --no-deps -e WORKER=competitor-settings worker node dist/main.js set <COMPETITOR> --source <SOURCE> --photo-hosts '<HOST>/<ШЛЯХ>/' --name '<NAME>'`. Шлях зі знаком долара в одинарних лапках, щоб його не зачепила оболонка.
- Новий сайт: ця сама команда `set` замість `pmset` на кроці 6 фази 2 і кроці 2 фази 3. Сайт з'являється з вимкненими перемикачами, тож ніч його не читає і не перекладає до «так» власника, а `--only`, `--probe` і ціни на запит уже працюють. Увімкнути на екрані замість `COMPETITOR_<X>_NIGHTLY_EMBED` на кроці 10 фази 3.
- Сайт, доданий у `.env` уже після перенесення, працює з `.env`; перенести його тими самими кроками 1-3.
- Ліміт у запитанні перед увімкненням `app` бере з `TRANSLATE_BUDGET_USD` і `EMBED_BUDGET_USD` на своєму старті: після зміни ліміту перестворити `app`, інакше екран показує старий.

Відкат: попередній образ з `--skip-migrate`. Таблиця лишається, старий код її не читає й бере все з `.env`: зміни, зроблені на екрані, перестають діяти (вимкнений на екрані сайт знову читається й перекладається, якщо він увімкнений у `.env`), а назву найближчий імпорт поверне з `.env`. Тож перед відкатом звірити `.env` з виводом `list`.

## Фото конкурентів через сервіс збору
З релізу 2026-12-31 worker бере фото всіх конкурентів через сервіс збору (docs/integrations.md, «Маршрут фото»). Міграції й нових змінних немає: `SCRAPER_API_URL` і `SCRAPER_API_KEY` уже стоять. Порядок важливий: сервіс без цього маршруту відповідає помилкою, і нові фото всіх конкурентів відкладаються.

**1. На Mac, до пушу: сервіс віддає фото (лише читає).** По одному фото кожного конкурента з ключем проєкту: статус 200 і `Content-Type: image/…`, sha256 дорівнює збереженому. `401` без ключа нічого не доводить. 503 `photo_unavailable` на всі фото: на сервері сервісу не працює контейнер `photos`, пуш відкласти.

**2. На сервері після ssh, після деплою: 50 фото `competitor-g` (пише, платний, до $0,01).** Лише після прямого OK юриста (docs/decisions.md 2026-12-31). Очікується `photos: embedded` близько 50, `failed` і `deferred` майже немає, `spent $0.01`. `exit=0` з `--limit` нічого не доводить: він буде й тоді, коли всі 50 відкладено, тож дивитись на числа й приклади помилок під ними.
```bash
pm run --rm --no-deps -e WORKER=embed -e EMBED_BUDGET_USD=0.05 worker node dist/main.js --only competitor-g --limit 50; echo "exit=$?"
```

**3. Решта фото `competitor-g`.** «Конкуренти на проді», фаза 3: крок 3 (кошторис), «так» власника, крок 4 з погодженим лімітом. 56 тис. фото це близько 4,6 год і 20-26 ГБ з місячної межі пулу. Після нього крок 8 (спільні категорії) і нічні перемикачі на екрані.

**Відкат.** Попередній образ бере фото напряму з хостів магазинів, база та сама.

## Конкуренти на проді
Рішення власника 2026-12-01 (docs/decisions.md): дані з живих проходів сервісу збору на сервері, по одному конкуренту й по кроку, кожен після результату попереднього. Спершу конкурент повністю пройдений і перевірений у сервісі збору (його адмінка: повнота полів, втрати, записи). Потім фаза 2: синхронізація й огляд даних без платних викликів. Лише потім фаза 3: переклад і вектори. Другий конкурент так само, з приміткою в кроці 6 фази 2. Фаза 2 лише на релізі з `COMPETITOR_<X>_NIGHTLY_EMBED` (`.env.example`): старіший реліз бере в нічні ембедінги всіх конкурентів у базі, тож перша ж ніч після імпорту заплатила б за їхні вектори.

`<COMPETITOR>` це `competitor-<x>` (коди: `COMPETITOR_CODES` у `src/competitors/supplier-codes.ts`), `<X>` та сама літера великою (`A` … `G`), `<API_DOMAIN>` домен API сервісу збору. Назви конкурентів, джерела сервісу й домен лише в `.env` сервера, не в репо.

Крім `pm` (розділ «Теки на сервері»), у сесії ssh потрібні ще дві функції. `sc` запускає команду сервісу збору (його docs/deploy.md, «Налаштування джерел і ключі»):
```bash
sc() { (cd /var/www/projects/scraper-service && IMAGE_TAG=$(cat current_tag) docker compose --project-name scraper-service --env-file .env --file release/compose.yml run --rm -T migrate scraper-service "$@"); }
```
`pmset <НАЗВА>` пише одну змінну в `.env` promo-match. Значення вводиться без показу; рядок з тією самою назвою, також порожній, замінює, а не дописує другий. Друкує `<НАЗВА> written` чи `<НАЗВА> not changed: empty`.
```bash
pmset() { (cd /var/www/projects/promo-match && umask 077 && printf '%s: ' "$1" && IFS= read -rs V && echo && if [ -z "$V" ]; then echo "$1 not changed: empty"; else sed -i "/^$1=/d" .env && { [ -z "$(tail -c1 .env)" ] || echo >> .env; } && printf '%s=%s\n' "$1" "$V" >> .env && echo "$1 written"; fi); }
```
Прибрати змінну (пише): `pmset` з порожнім вводом нічого не міняє, тож окремою командою.
```bash
cd /var/www/projects/promo-match && sed -i '/^<НАЗВА>=/d' .env && grep -c '^<НАЗВА>=' .env
```
Очікується `0`.

**`competitor-d` і `competitor-e`, що інакше (2026-12-29).** Міграції немає, пам'ять worker 2g, ліміт бази 7g вистачає.
1. Вектори лише на релізі, що читає WebP (docs/integrations.md, «Ембедінги каталогу»): на старішому кожне фото `competitor-d` і частина фото `competitor-e` стають `failed` (безплатно, але без вектора й картинки), і повертає їх лише `--retry-failed`.
2. Фаза 2 з `<X>` = `D` і `E`, але `COMPETITOR_<X>_SOURCE` у `.env` лише після «так» власника на кошторис перекладу («Новий конкурент при ввімкненому нічному перекладі»). До того кроки 7, 8 і 10 запускати з `-e COMPETITOR_<X>_SOURCE=<SOURCE> -e COMPETITOR_<X>_NAME=<NAME>` після `-e WORKER=import`; крок 10 перекладу не робить, бо має `-e TRANSLATE_BUDGET_USD=`. На кроці 8 очікується `competitor-d` близько 3434 моделей, 17,5 тис. варіантів, 117,5 тис. цін, 18,8 тис. фото, `competitor-e` 2322 моделі, 19,5 тис. цін, 20,8 тис. фото; на кроці 10 у `competitor-d` близько 1510 товарів з парою, у `competitor-e` жодного (коду й EAN сайт не дає).
3. `COMPETITOR_<X>_PHOTO_HOSTS`: в обох один хост фото, окремий від магазину, тож без шляху.
4. Фаза 3 лише після «так» власника на кошторис кожного: локально 2026-12-29 `competitor-d` переклад до $0,92 (7265 текстів), вектори до $1,95 (15 843 фото й 3434 тексти); `competitor-e` до $0,45 (5100) і до $1,30 (10 437 фото й 2322 тексти). Числа звірити сухим прогоном на сервері.

**`competitor-c`, що інакше (2026-12-28).** Міграції в його релізі немає, пам'ять worker лишається 2g.
1. Сервіс збору: джерело ввімкнене і пройшло сайт ще раз, бо в 1167 товарів бракує фото. Крок 1 фази 2 показує останній запуск.
2. До імпорту `DB_MEM_LIMIT` 8g: розділ «Підняти ліміт», три кроки.
3. Фаза 2 з `<X>` = `C`, але `COMPETITOR_C_SOURCE` у `.env` лише після «так» власника на кошторис перекладу: якщо на сервері задано `TRANSLATE_BUDGET_USD`, найближчий нічний імпорт почне перекладати платно, до $0,50 за ніч («Новий конкурент при ввімкненому нічному перекладі»). До того кроки 7, 8 і 10 запускати з `-e COMPETITOR_C_SOURCE=<SOURCE> -e COMPETITOR_C_NAME=<NAME>` після `-e WORKER=import`; крок 10 перекладу не робить, бо має `-e TRANSLATE_BUDGET_USD=`. На кроці 8 очікується близько 20,7 тис. моделей, 105 тис. варіантів, 392 тис. цін і рядок `plan`; на кроці 10 `… products matched, 0 name our suppliers; pairs by code 0, by EAN …` (локально 8584 товари) і `exit=0`. Імпорт локально 83 с. `exit=134` і `heap out of memory` означає, що стрічка виросла: імпорт повторити безпечно, оренда звільниться сама за 30 хвилин, далі розбиратись з кодом, а не піднімати ліміт.
4. Після імпорту розмір бази командою розділу «Пам'ять бази».
5. Друга ціна (3%) з'являється одразу після імпорту; відсоток змінює адмін на «Постачальники і конкуренти», вкладка «Конкуренти». Вкладку браузера, відкриту до релізу, треба оновити: старий екран не знає підпису «продають лише з нанесенням» і відхилить відповідь пошуку з таким товаром.
6. Фаза 3 лише після «так» власника на кошторис: локально 2026-12-28 переклад до $3,13, вектори до 5 фото на товар до $9,49. Числа звірити сухим прогоном на сервері.

**`competitor-g`, що інакше (2026-12-29).** Міграції в його релізі немає, пам'ять worker лишається 2g (локально імпорт проходить з 650 МБ). Екран не змінився, друга ціна (знижка за онлайн-замовлення) його не стосується.
1. Сервіс збору: на кроці 1 фази 2 останній запуск джерела має бути `succeeded` і `is_complete` `t`. Локальна стрічка, на якій перевірено адаптер, закінчувалась запуском, що лише дочитував пропущене (`f`), тож на сервері потрібен повний прохід.
2. До імпорту розмір бази командою розділу «Пам'ять бази» і ліміт не менше 8g (його ставлять для `competitor-c`). Рядки `competitor-g` додають близько 340 МБ.
3. Фаза 2 з `<X>` = `G`, але `COMPETITOR_G_SOURCE` у `.env` лише після «так» власника на кошторис перекладу: якщо на сервері задано `TRANSLATE_BUDGET_USD`, найближчий нічний імпорт почне перекладати платно, до $0,50 за ніч («Новий конкурент при ввімкненому нічному перекладі»). До того кроки 7, 8 і 10 запускати з `-e COMPETITOR_G_SOURCE=<SOURCE> -e COMPETITOR_G_NAME=<NAME>` після `-e WORKER=import`; крок 10 перекладу не робить, бо має `-e TRANSLATE_BUDGET_USD=`. На кроці 8 очікується близько 12,4 тис. моделей, 47,6 тис. варіантів, 414 тис. цін, 180 тис. фото і рядок `plan`; на кроці 10 близько 4500 товарів з парою, з них за кодом 3364 (`… products matched …; pairs by code …, by EAN …`), і `exit=0`. Імпорт локально до 42 с. Пар менше, якщо на проді немає когось із Midocean, Macma чи Axpol або їхній каталог новіший.
4. Після імпорту знову розмір бази. До векторів `DB_MEM_LIMIT` 9g: розділ «Підняти ліміт», три кроки (спершу `free -m`).
5. Фаза 3 лише після «так» власника на кошторис: локально 2026-12-29 переклад до $2,16, вектори до 5 фото на товар до $6,85 (56 286 фото й 12 440 текстів). Числа звірити сухим прогоном на сервері. `COMPETITOR_G_PHOTO_HOSTS`: один хост фото, окремий від хоста магазину, тож без шляху.

**`competitor-f`, що інакше (2026-12-29).** Міграції в його релізі немає, пам'ять worker лишається 2g (локально імпорт проходить з 350 МБ). Вкладку, відкриту до релізу, треба оновити: старий екран не знає підпису «обов'язкову доплату платять окремо» і відхилить відповідь пошуку з таким товаром.
1. Сервіс збору: на кроці 1 фази 2 останній запуск джерела має бути `succeeded` і `is_complete` `t`. Локальна стрічка, на якій перевірено адаптер, закінчувалась запуском, що лише дочитував пропущене (`f`), тож на сервері потрібен повний прохід.
2. Пам'ять бази: рядки додають близько 30 МБ, разом з векторами близько 110 МБ. Якщо 9g уже стоїть (його ставлять перед векторами `competitor-g`), нічого міняти не треба; без векторів `competitor-g` вистачає 8g.
3. Фаза 2 з `<X>` = `F`, але `COMPETITOR_F_SOURCE` у `.env` лише після «так» власника на кошторис перекладу: якщо на сервері задано `TRANSLATE_BUDGET_USD`, найближчий нічний імпорт почне перекладати платно («Новий конкурент при ввімкненому нічному перекладі»). До того кроки 7, 8 і 10 запускати з `-e COMPETITOR_F_SOURCE=<SOURCE> -e COMPETITOR_F_NAME=<NAME>` після `-e WORKER=import`; крок 10 перекладу не робить, бо має `-e TRANSLATE_BUDGET_USD=`. На кроці 8 очікується близько 2057 моделей і варіантів, 39,9 тис. цін, 13,6 тис. фото і рядок `plan`; на кроці 10 близько 629 товарів з парою, усі за кодом, і `exit=0`. Пар менше, якщо каталог Easy Gifts на проді новіший.
4. `COMPETITOR_F_PHOTO_HOSTS`: хост фото це сам магазин, тож потрібен шлях, і в ньому є знак долара. На кроці 2 фази 3 вводити значення в одинарних лапках, разом з ними: `'<HOST>/$<СЕГМЕНТ>/<ШЛЯХ>/'`. Без лапок Docker Compose читає `$<СЕГМЕНТ>` як змінну й викидає його; запуск ембедінгів тоді зупиняється з `COMPETITOR_F_PHOTO_HOSTS: … is no photo host`, нічого не заплативши.
5. Фаза 3 лише після «так» власника на кошторис: локально 2026-12-29 переклад до $0,19 (3481 текст), вектори до 5 фото на товар до $0,95 (7745 фото й 2057 текстів). Числа звірити сухим прогоном на сервері.

### Фаза 2. Синхронізація й огляд (без платних викликів)
Порядок першого імпорту конкурента з щогодинним cron (з 2026-12-07): конкурент, якого сьогодні ще не імпортували, стоїть у плані кожної години з 01:17 (`src/worker.ts`, `COMPETITOR_SCHEDULE`), тож щойно `.env` називає його джерело, найближчі :17 імпортують його самі, ще до дампа кроку 9. Тому кроки 7 і 8 з `-e COMPETITOR_<X>_SOURCE=<SOURCE>` після `-e WORKER=import`, як в огляді формату наприкінці фази, потім крок 9, потім з кроку 6 `COMPETITOR_<X>_NAME` і `COMPETITOR_<X>_SOURCE` (назва першою: імпорт без неї пише в `source` код конкурента) і одразу крок 10, краще між :20 і :10 наступної години. Якщо :17 настала раніше, біди немає: дамп уже є, нічний імпорт безплатний, поки `TRANSLATE_BUDGET_USD` немає, а крок 10 лише повторює його.
**1. На сервері після ssh: останні запуски сервісу збору (лише читає, транзакція READ ONLY; команда з docs/deploy.md сервісу збору).** Очікується в джерела конкурента останній запуск `succeeded`. `running`, `queued` чи `failed`: зупинитись, причину збою видно в `error`. `is_complete` `f` сам по собі не зупиняє: так позначені й дозбори, і замовлення цін, і прохід, що пропустив кілька десятків сторінок (так завантажено `competitor-b`, `-c` і `-g`); повноту каже кількість живих записів у плані імпорту (крок 8). `sc source list` показує лише розклад джерел, без запусків.
```bash
cd /var/www/projects/scraper-service && IMAGE_TAG=$(cat current_tag) docker compose --project-name scraper-service --env-file .env --file release/compose.yml exec -T postgres psql --username scraper --dbname scraper --command "BEGIN TRANSACTION READ ONLY" --command "SELECT id, source, status, trigger, is_complete, queued_at, finished_at, left(error, 80) AS error FROM scrape_runs ORDER BY id DESC LIMIT 10" --command "ROLLBACK"
```

**2. На сервері після ssh: ключі сервісу збору (лише читає, самих ключів не показує).** Видно, чи є активний ключ проєкту `promo_match`. Ключ, значення якого вже немає в `.env` promo-match (крок 4), відкликати після кроку 6: `sc api-key revoke <KEY_ID>`.
```bash
sc api-key list
```

**3. На сервері після ssh: API сервісу збору з хоста без ключа (лише читає).** Очікується `401`. Інший код чи сторінка Cloudflare: зупинитись.
```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://<API_DOMAIN>/v1/sources
```

**4. На сервері після ssh: змінні конкурентів у `.env` promo-match (лише читає).** Назви з `set` чи `empty`, без значень; значення лише в лімітів. Для першого конкурента рядка `TRANSLATE_BUDGET_USD` немає чи він порожній; для другого примітка в кроці 6.
```bash
cd /var/www/projects/promo-match && awk -F= '/^(SCRAPER_API_URL|SCRAPER_API_KEY|COMPETITOR_[A-Z]_[A-Z_]+)=/ { print $1, (length($0) > length($1) + 1 ? "set" : "empty") }' .env; grep -E '^(TRANSLATE_BUDGET_USD|EMBED_BUDGET_USD)=' .env
```

**5. На сервері після ssh: ключ promo-match у сервісі збору (пише, ключ друкується один раз).** Одразу крок 6, ключ ніде більше не зберігати. Пропустити, якщо `SCRAPER_API_KEY set` на кроці 4 і ключ діє.
```bash
sc api-key create promo_match
```

**6. На сервері після ssh: змінні цього конкурента в `.env` promo-match (пише).** По одній команді на змінну: `SCRAPER_API_KEY` це ключ кроку 5, `SCRAPER_API_URL` це `https://<API_DOMAIN>` без шляху, `COMPETITOR_<X>_SOURCE` назва джерела в сервісі збору, `COMPETITOR_<X>_NAME` назва на екрані. Без `TRANSLATE_BUDGET_USD`, `COMPETITOR_<X>_PHOTO_HOSTS` і `COMPETITOR_<X>_NIGHTLY_EMBED`: тоді нічний імпорт синхронізує конкурента безплатно, а нічні ембедінги його не беруть. Перезапуск `app` не потрібен: назву пише імпорт у `source`. Потім команда кроку 4: у цих чотирьох `set`.

Лише другий конкурент, коли `TRANSLATE_BUDGET_USD` уже задано (крок 10 фази 3 першого), і перед усіма `pmset` нижче: прибрати цей рядок командою «Прибрати змінну» вище, з `TRANSLATE_BUDGET_USD` замість `<НАЗВА>`. Ліміт діє на кожен імпорт усіх конкурентів, тож нічний імпорт перекладав би нового за гроші ще до огляду. Повернути на кроці 10 фази 3 другого; нові тексти першого тим часом лишаються німецькими й перекладуться потім.
```bash
pmset SCRAPER_API_KEY
```
```bash
pmset SCRAPER_API_URL
```
```bash
pmset COMPETITOR_<X>_SOURCE
```
```bash
pmset COMPETITOR_<X>_NAME
```

**7. На сервері після ssh: проба (лише читає сервіс збору).** Очікується рядок джерела `enabled, last run succeeded, complete`. Помилка зі сторінкою Cloudflare чи кодом, крім 200 і 401: зупинитись.
```bash
pm run --rm --no-deps -e WORKER=import worker node dist/main.js --only <COMPETITOR> --probe
```

**8. На сервері після ssh: план імпорту (лише читає сервіс збору й БД).** Огляд формату за звітом: моделі, варіанти, ціни без кількості, нерозібрана вага, коди постачальників, яких ми не імпортуємо, попередження; рядок `… texts to translate, up to $… at list prices` це ціна перекладу на фазі 3.
```bash
pm run --rm --no-deps -e WORKER=import worker node dist/main.js --only <COMPETITOR> --dry-run
```

**9. На сервері після ssh: дамп перед першим імпортом (пише).** Очікується `scheduled-....dump, <N> bytes, …`.
```bash
cd /var/www/projects/promo-match && /var/www/projects/promo-match-deploy/backup.sh dump
```

**10. На сервері після ssh: імпорт без перекладу (пише, безплатно).** Не під час нічного запуску й деплою: команда запускає імпорт, лише коли процесів з `promo-match-deploy` (`nightly.sh`, `deploy-entry.sh`) немає, інакше друкує їх і `busy`. `-e TRANSLATE_BUDGET_USD=` вимикає переклад, навіть коли він є в `.env`. Очікується звіт імпорту з рядками `… texts stay German: TRANSLATE_BUDGET_USD is not set` і `… products matched by code of … that name our suppliers`, `exit=0`.
```bash
cd /var/www/projects/promo-match && if pgrep -fa promo-match-deploy; then echo 'busy: nightly or deploy running, wait'; else pm run --rm --no-deps -e WORKER=import -e TRANSLATE_BUDGET_USD= worker node dist/main.js --only <COMPETITOR>; echo "exit=$?"; fi
```

**11. Огляд (власник, у браузері).** Каталог, область «Конкуренти»: назви й описи німецькою, ціни з підписом умов, дата збору, посилання на сторінку конкурента; на картці моделі постачальника «У конкурентів» зіставлені за кодом. «Пошук» з самим кодом моделі постачальника (область «Усі») безплатний і показує модель постачальника й товари конкурента, що її продають; текстом чи фото конкурента до векторів не знайти. Фото ще немає: на екрані лише копії, а вони з'являються з векторами. Категорія на картці конкурента до найближчого нічного `competitor-categories` лише його власна. Підсумок: «формат влаштовує» або список правок адаптера.

Пари за кодом по постачальниках (лише читає, транзакція READ ONLY), коди з `examples` годяться для «Пошуку»:
```bash
cd /var/www/projects/promo-match && pm exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' <<'SQL'
BEGIN TRANSACTION READ ONLY;
SELECT s.code AS supplier, count(*) AS pairs, (array_agg(m.code ORDER BY m.code))[1:3] AS examples
FROM competitor_match cm
JOIN product_model m ON m.id = cm.model_id JOIN source s ON s.id = m.source_id
JOIN product_model c ON c.id = cm.competitor_model_id JOIN source cs ON cs.id = c.source_id
WHERE cs.code = '<COMPETITOR>'
GROUP BY s.code ORDER BY pairs DESC;
ROLLBACK;
SQL
```

- Відтепер щоночі імпорт читає конкурента безплатно, ембедінги пропускають його з рядком `<COMPETITOR>: COMPETITOR_<X>_NIGHTLY_EMBED is not on, no vectors without --only <COMPETITOR>`, а `competitor-categories` ставить спільні категорії за кодом (безплатно).
- Прод 2026-12-09 о 01:17 (`nightly.log`, вивід власника): `competitor-a` імпортовано за $0, 8027 моделей без змін, бо останній прохід сервісу збору від 2026-12-07 (`not complete`); тексти лишились німецькими (`TRANSLATE_BUDGET_USD` не задано), векторів немає, спільні категорії за кодом прибрали 2 рядки. `competitor-b` стоїть у плані кожної години, запусків немає.

Огляд формату до повного проходу, коли в сервісі збору є лише частина записів конкурента: кроки 2-5 як вище, на кроці 6 лише `SCRAPER_API_KEY` і `SCRAPER_API_URL`, а в командах кроків 7 і 8 після `-e WORKER=import` ще `-e COMPETITOR_<X>_SOURCE=<SOURCE>`. Без джерела в `.env` нічний імпорт конкурента не читає (`<COMPETITOR>: COMPETITOR_<X>_SOURCE is not set, not read`), тож у БД нічого не потрапляє. `complete: yes` у звіті кроку 8 означає лише, що адаптер розібрав живі записи сервісу, а не що прохід сервісу повний: останній запуск `failed` чи `cancelled` дає рядок `WARNING the service's last run of the source <статус>`, неповний `succeeded` не дає нічого, і жоден імпорту не зупиняє. Стан проходу дивитись кроком 1. Після повного проходу: крок 1, на кроці 6 джерело й назва, далі кроки 7-11.

### Фаза 3. Переклад і вектори (платне, по кроку)
`competitor-a` пройдено 2026-12-23 (числа: docs/integrations.md, «Етап 8б»), ліміт його векторів власник підняв до $8. Кроки лишаються для решти; їхні ліміти власник називає після кошторису (крок 3).

Ліміти разового запуску за прайсом (рішення 2026-12-01): переклад $4 на обох конкурентів разом, вектори competitor-a $7, competitor-b $8. Кожен запуск пише оплачене у «Витрати» клієнта з націнкою, як усі дії.

Перед векторами конкурента звірити розмір бази з лімітом пам'яті контейнера: скільки додає кожен сайт і який ліміт йому потрібен, у таблиці розділу «Пам'ять бази». Коли база не вміщається в кеш, пошук читає з диска.

**1. На сервері після ssh: переклад (пише, платний).** `<BUDGET>` для першого конкурента 4, для другого лишок з 4. Не під час нічного запуску й деплою. Очікується `texts in English N of M (…, translated now … in … calls for $…, left German …)`; далі огляд англійських текстів у каталозі.
```bash
pm run --rm --no-deps -e WORKER=import -e TRANSLATE_BUDGET_USD=<BUDGET> worker node dist/main.js --only <COMPETITOR>
```

**2. На сервері після ssh: хости фото конкурента (пише).** Формат у `.env.example`: хост фото і, коли це сам магазин, шлях до фото.
```bash
pmset COMPETITOR_<X>_PHOTO_HOSTS
```

**3. На сервері після ssh: кошторис векторів (лише читає БД і 8 фото конкурента через сервіс збору, без платних викликів).** Очікується `<COMPETITOR>: … estimate $… at list prices for … photos` і рядок текстів. Понад ліміт (competitor-a $7, competitor-b $8): зупинитись і спитати власника.
```bash
pm run --rm --no-deps -e WORKER=embed worker node dist/main.js --only <COMPETITOR> --dry-run
```

**4. На сервері після ssh: вектори у фоні (пише, платний).** `<BUDGET>` 7 для competitor-a, 8 для competitor-b; фото дає сервіс збору, близько 3 за секунду, тож 60 тис. фото це близько 5 год. Іде у фоні й не залежить від ssh, лог `embed-competitors.log`. Не під час нічного запуску: два запуски ембедінгів разом на слабкому каналі ловлять таймаути.
```bash
cd /var/www/projects/promo-match && umask 077 && IMAGE_TAG=$(cat current_tag) setsid nohup docker compose --project-name promo-match --env-file .env -f release/docker-compose.yml run --rm --no-deps -T --name promo-match-embed-<COMPETITOR> -e WORKER=embed -e EMBED_BUDGET_USD=<BUDGET> worker node dist/main.js --only <COMPETITOR> </dev/null >>embed-competitors.log 2>&1 &
```

**5. На сервері після ssh: хід запуску (лише читає).** Очікується `photos: embedded …`, `spent $…` і `done`; коли контейнера вже немає, запуск закінчився. Багато `failed` чи `deferred` у рядку фото: зупинити запуск і розібратись за кодом поруч (docs/integrations.md, «Маршрут фото»). `FAIL … pending` з підказкою запустити ще раз: повторити крок 4 з лишком ліміту.
```bash
cd /var/www/projects/promo-match && tail -n 30 embed-competitors.log && docker ps --filter name=promo-match-embed-<COMPETITOR> --format '{{.Status}}'
```
Поки йдуть фото, лог мовчить: рядки з'являються лише в кінці. Скільки вже зроблено, каже база (лише читає):
```bash
docker exec -i promo-match-db-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -q -At -F" | "' <<'SQL'
BEGIN TRANSACTION READ ONLY;
SELECT s.code, count(*) FROM photo_embedding e JOIN photo p ON p.id = e.photo_id JOIN product_model m ON m.id = p.model_id JOIN source s ON s.id = m.source_id WHERE s.kind = 'competitor' GROUP BY 1;
ROLLBACK;
SQL
```

**Зупинити запуск (пише).** SIGTERM: запуск дописує оплачені вектори й записує витрати, решта доїде наступним запуском. `-t 45`, бо воркер виходить до 30 с після сигналу, а без нього Docker убиває контейнер за 10 с, і витрати можуть не записатись.
```bash
docker stop -t 45 promo-match-embed-<COMPETITOR>
```

**6. Огляд (власник, у браузері).** Фото конкурента в каталозі, пошук в області «Конкуренти» і «Усі». Окремим кроком переміряти плани пошуку з `scope` на проді (docs/integrations.md, «Етап 8б», пункт «Пошук»).

**7. На сервері після ssh: спільні категорії конкурента, план і замір (лише читає).**
```bash
pm run --rm --no-deps -e WORKER=competitor-categories worker node dist/main.js --only <COMPETITOR> --dry-run
```

**8. На сервері після ssh: спільні категорії, запис (пише, безплатно).**
```bash
pm run --rm --no-deps -e WORKER=competitor-categories worker node dist/main.js --only <COMPETITOR>
```

**9. На сервері після ssh: замір «той самий товар» (лише читає).** Числа власнику: за ними рішення про показ «ймовірно той самий» (docs/integrations.md, «Етап 8б»).
```bash
pm run --rm --no-deps -e WORKER=competitor-photo-match worker node dist/main.js --only <COMPETITOR>
```

**10. На сервері після ssh: нічні оновлення (пише `.env`).** `TRANSLATE_BUDGET_USD` значення `0.5`: переклад нових текстів до $0,50 за ніч на всіх конкурентів. `COMPETITOR_<X>_NIGHTLY_EMBED` значення `on`: нові фото й тексти конкурента щоночі в межах `EMBED_BUDGET_USD`. Перезапуск не потрібен, нічний запуск читає `.env` сам.
```bash
pmset TRANSLATE_BUDGET_USD
```
```bash
pmset COMPETITOR_<X>_NIGHTLY_EMBED
```

**11. На сервері після ssh: наступного ранку (лише читає).** Очікується рядок перекладу конкурента, його ембедінги без рядка `is not on` і `nightly: done`.
```bash
cd /var/www/projects/promo-match && grep -E '<COMPETITOR>|nightly:' nightly.log | tail -n 30
```

**12. На сервері після ssh: витрати за місяць (лише читає).**
```bash
pm run --rm --no-deps -e WORKER=costs-report worker node dist/main.js
```

### Відкат конкурентів
- Не синхронізувати: прибрати `SCRAPER_API_URL` командою «Прибрати змінну», наступна ніч пише `SCRAPER_API_URL is not set, none read`. Один конкурент: вимкнути нічний імпорт на вкладці «Конкуренти», а для сайту, ще не перенесеного в базу, прибрати його `COMPETITOR_<X>_SOURCE`. Зупинити ще й ціни на запит: `set <COMPETITOR> --source none` («Налаштування конкурентів у базі»). Дані лишаються, екран типово на постачальниках.
- Нічні платні дії: вимкнути нічні вектори на вкладці «Конкуренти» (для сайту, ще не перенесеного в базу, прибрати `COMPETITOR_<X>_NIGHTLY_EMBED`) чи прибрати `TRANSLATE_BUDGET_USD` (переклад усіх конкурентів) командою «Прибрати змінну» на початку розділу.
- Платний запуск: `docker stop -t 45 promo-match-embed-<COMPETITOR>`, оплачене записується.
- Ключ: `sc api-key revoke <KEY_ID>`.
- Прибрати дані конкурентів повністю: лише з дампа кроку 9 фази 2 і словом власника.

## Відкат
- Код: на Mac `ssh -F /dev/null -i ~/.ssh/promo_match_deploy -o IdentitiesOnly=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=6 -o UserKnownHostsFile=~/.ssh/promo_match_known_hosts '<SSH_USER>@<HOST>' '<PREVIOUS_TAG> --skip-migrate'`, `<PREVIOUS_TAG>` з `previous_tag` на сервері. `--skip-migrate` пропускає й міграції, і категорії. Міграції назад не відкочуються, тому вони лише additive: нові таблиці й колонки, без видалень у тому ж релізі. Єдиний виняток `embedding_halfvec` (2026-12-28): старий образ з нею працює («Вектори в половинній точності»).
- Відкат на образ до 2026-12-07 (без мітки `promo-match.import-schedule=hourly`) при щогодинному crontab: `nightly.sh` запускає його лише о 01:17 і щогодини пише `image <TAG> has no hourly import schedule`, бо старий worker імпортував би всіх постачальників дня щогодини з платними ембедінгами. Crontab міняти не треба; години з карток тоді не діють.
- База: лише з дампу (`backups/predeploy-*` чи `scheduled-*`), разом із Claude: зупинити `app`, відновити дамп, звірити лічильники за `deploy/counts.sql`.
- Екран: відкат на тег до етапу 6 повертає старий екран на `/`. API й вхід ті самі, сесії й посилання `/invite#`, `/reset#` діють і там.

## Коли міграція впала
- Міграція з `lock_timeout` 5 с, що не дочекалась блокування (імпорт тримав таблицю), відкочується; `migrate deploy` далі зупиняється, доки її не позначити: `pm run --rm --no-deps worker ./node_modules/.bin/prisma migrate resolve --rolled-back <назва міграції>`, лише після `migrate status`.
- Побудова індексу `CREATE INDEX CONCURRENTLY`, що впала, лишає індекс INVALID: `pm exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "DROP INDEX CONCURRENTLY \"<назва індексу>\""'`, потім `migrate resolve --rolled-back` і повторний деплой. Назва індексу в файлі міграції. `CREATE INDEX CONCURRENTLY` чекає транзакцій, що почалися раніше, тож довгий запит на момент деплою затримує міграцію.

## Нотатки до міграцій
Усі 19 міграцій до `20261107112038_user_roles_invites` уже є в перенесеній базі; нотатки потрібні для розгортання з нуля й для нових міграцій.
- Файли `prisma/migrations/**/migration.sql` комітяться разом зі зміною схеми: без них сервер стартує з тією БД, що є, і `migrate deploy` нічого не каже.
- Образ БД `pgvector/pgvector:<версія>-pg18-trixie`: тег оновлювати лише в межах pg18 і однаково в обох compose; новий major Postgres тільки через бекап і відновлення.
- Міграції з зовнішніми ключами на `photo`, `product_model` і `source` (`embeddings`, `embedding_checks`, `categories`, `own_products`, `photo_search_rank`, `own_product_details`) чекають блокування не довше 5 с (`lock_timeout`), як і `variant_offer` (nullable-колонка `variant.offer` без DEFAULT: рядки не переписуються, `variant` блокується на мить). `model_specs`, `model_print_facts` і `result_grade` без нього чекають транзакцію імпорту, а пошук тим часом стоїть: деплой тримає `.deploy.lock`, тож з нічним імпортом не зустрічається. `search_journal` (нова таблиця, ключ на `app_user`, `lock_timeout` 5 с) блокує `app_user` на мить; запис рядків і чистку журналу робить застосунок, тож у перші хвилини після деплою стара копія ще пише в журнал, а чистить лише одна з двох. `search_settings` (`lock_timeout` 5 с): колонка `search_journal.settings` без DEFAULT і її CHECK блокують журнал на один прохід по рядках (фото в TOAST не читаються), нова таблиця з ключем на `app_user` блокує його на мить. Після деплою стара копія ще пише в журнал рядки без `settings`, а з новими типовими з `search_settings` працює лише нова; адміну на сервері нічого робити не треба, без збереженого рядка діє те, що було до перемикачів. `source_settings` (2026-11-29, `lock_timeout` 5 с): нова таблиця з ключами на `source` і `app_user` блокує їх на мить і одразу пише рядок кожному постачальнику з `source`: Makito, Macma й Easy Gifts на паузі, Axpol зі знижкою 25, Blue Collection 45, решта щодня. Ручного кроку немає: перша ніч після деплою вже читає розклад з бази, а перший рядок імпорту в `nightly.log` (`schedule: day N in Europe/Kyiv, due …; left out …`) показує, кого читає й кого пропустив з причиною; постачальник, якого на момент міграції ще не було в `source`, буде там `not set up`, доки адмін не збереже його картку. `deploy/export-db.sh` перед очищенням користувачів знімає з налаштувань логін автора, самі налаштування лишаються. Відкат образу на попередній реліз таблицю лишає, а старий код її не читає й бере паузи й знижки з коду, як до етапу 7. `competitor_match` (2026-11-30, `lock_timeout` 5 с): новий тип `match_method` і порожня таблиця з двома ключами на `product_model` блокують її на мить для запису (читання й пошук не стоять); рядки пише лише імпорт конкурента. Відкат образу таблицю лишає, старий код її не читає. `ai_cost` (2026-12-01, `lock_timeout` 5 с): два нові типи й порожня таблиця з ключем на `sync_run` блокують його на мить; рядки пише застосунок (пошук) і worker (запуски), ручного кроку немає. `lock_timeout` лишається в сесії міграцій, тож наступна міграція з `CREATE INDEX CONCURRENTLY` має починатися з `RESET lock_timeout`, як `reset_lock_timeout`. Відкрита до деплою вкладка зі старим екраном на кожен пошук показує помилку читання відповіді (старий екран чекає `costUsd`), доки її не перезавантажать: після деплою оновити сторінку. Відкат образу таблицю лишає, старий код її не пише, і рядок пошуку знову показує ціну за прайсом. Старий код не розрізняє `source.kind`: після першого імпорту конкурентів відкат покаже їх у пошуку за кодом і в каталозі, тож перед таким відкатом прибрати `SCRAPER_API_URL` не досить, потрібна окрема чистка.
- `source_import_hour` (2026-12-07, `lock_timeout` 5 с): колонка `source_settings.import_hour` зі сталим DEFAULT 1 і CHECK 0-23 не переписує таблицю, блокує її на мить; наявні рядки отримують 01, тобто розклад до переходу. Ручні кроки після релізу: «Перехід на щогодинний запуск» у розділі «Розклад». Відкрита до деплою вкладка зі старим екраном на «Зберегти» в картці постачальника отримує 400 (без `importHour`), доки її не перезавантажать. Відкат образу колонку лишає, старий код її не читає (див. «Відкат»).
- `competitor_price_orders` (2026-12-23, `lock_timeout` 5 с): дві нові порожні таблиці, `competitor_price_order` і `competitor_price_snapshot`; зовнішні ключі блокують `product_model` на мить, під час імпорту моделей можуть не дочекатись («Коли міграція впала»). Відкат образу таблиці лишає, старий код їх не читає; замовлення, що йшло, сервіс збору закінчує сам, а його ціни застосунок забере після повернення нового образу, якщо минуло менше 48 годин. Нових змінних немає: `app` читає ті самі `SCRAPER_API_URL`, `SCRAPER_API_KEY` і `COMPETITOR_A_SOURCE`, що й `worker`.
- `competitor_settings` (2026-12-30, `lock_timeout` 5 с): нова порожня таблиця; зовнішні ключі блокують `source` і `app_user` на мить, під час імпорту можуть не дочекатись («Коли міграція впала»). Значень у міграції немає, їх переносить команда («Налаштування конкурентів у базі»).
- `price_comparisons` (2026-12-29, `lock_timeout` 5 с): дві нові порожні таблиці, `price_comparison` і `price_comparison_item`; зовнішній ключ блокує запис у `product_model` на мить, під час довгої транзакції імпорту може не дочекатись («Коли міграція впала»). Відкат образу таблиці лишає, старий код їх не читає. Порівняння вводять руками, імпорт їх не відновить: після відновлення з дампу звірити їхні рядки в `deploy/counts.sql`.
- `comparison_printing` (2026-12-29, `lock_timeout` 5 с): новий тип і колонка `price_comparison.printing` зі сталим DEFAULT `none`, таблиця не переписується, наявні порівняння лишаються без друку. Відкат образу колонку лишає, старий код її не читає й не пише. Нових змінних немає.
- `price_collection_runs` (2026-12-30, `lock_timeout` 5 с): дві нові порожні таблиці, `price_collection_run` і `price_collection_item`; зовнішні ключі блокують запис у `price_comparison`, `product_model` і `competitor_price_order` на мить, під час довгої транзакції імпорту можуть не дочекатись («Коли міграція впала»). Відкат образу таблиці лишає: старий код доведе вже зроблені замовлення, решта черги стоїть, а новий образ продовжить її, якщо запуску менше 48 годин. Старий код у порівнянні читає лише останню сітку товару, тож тиражі, яких «Зібрати всі ціни» не просила, у ньому знову «не зібрано», доки не повернеться новий образ; дані не губляться. Нових змінних немає.
- `competitor_match_decision` (2026-12-30, `lock_timeout` 5 с): нове значення `manual` типу `match_method` і одна нова порожня таблиця; зовнішні ключі блокують запис у `product_model` на мить, під час довгої транзакції імпорту можуть не дочекатись («Коли міграція впала»). Відкат образу таблицю лишає: старий код показує ручні пари як решту, але рішень не знає, тож його нічний імпорт повертає зняті пари, а ручну губить, лише коли її згодом дав і перестав давати код чи EAN. Рішення при цьому не губляться, і перший імпорт конкурента новим образом усе виправить. Рішення вводять руками, імпорт їх не відновить: після відновлення з дампу звірити їхні рядки в `deploy/counts.sql`. Нових змінних немає.
- `client_document_settings` (2026-12-31, `lock_timeout` 5 с): чотири нові таблиці, `client`, `user_profile`, `numbering` (п'ять рядків) і `document_settings` (один рядок з типовими значеннями); зовнішні ключі блокують запис у `app_user` на мить. Відкат образу все лишає: старий код цих таблиць не читає. Нових змінних немає. Після релізу адмін вводить на екрані реквізити фірми й наступні номери за вже виданими документами. З цієї міграції в дампах бази є персональні дані клієнтів: тримати їх з правами 600 і не копіювати без потреби.
- `client_orders` (2026-12-31, `lock_timeout` 5 с): новий тип `client_order_status` і три нові порожні таблиці, `client_order`, `client_order_item`, `client_order_quantity`; зовнішні ключі блокують запис у `client`, `own_product` і `variant` на мить, під час довгої транзакції імпорту можуть не дочекатись («Коли міграція впала»). Відкат образу таблиці лишає, старий код їх не читає. Нових змінних немає, ручного кроку після релізу теж. Замовлення вводять руками, імпорт їх не відновить: після відновлення з дампу звірити їхні рядки в `deploy/counts.sql`. У них ціни закупівлі й націнка, тож дампи й далі з правами 600.
- `client_offers` (2026-12-31, `lock_timeout` 5 с): три нові порожні таблиці, `offer_item_text`, `offer_item_photo`, `offer`; зовнішні ключі блокують запис у `client_order`, `client_order_item` і `photo` на мить, під час довгої транзакції імпорту можуть не дочекатись («Коли міграція впала»). Відкат образу таблиці лишає, старий код їх не читає. Нових змінних немає. Шрифти PDF лежать в образі (`assets/fonts`). До першої пропозиції адмін вводить реквізити й наступний номер серії `offer`, менеджер ім'я в «Моєму акаунті». Видані PDF лежать у базі й у кожному дампі: пропозиція на 3 товари близько 0,2 МБ, найбільша до 32 МБ. Коли `offer` перевищить 5 ГБ (`SELECT pg_size_pretty(pg_total_relation_size('offer'));`), переглянути, скільки дампів тримати, або винести PDF з бази. Після відновлення з дампу звірити рядки `offer` у `deploy/counts.sql`.
- `order_confirmations` (2027-01-01, `lock_timeout` 5 с): дві нові порожні таблиці, `offer_approval` і `order_confirmation`; зовнішні ключі блокують запис у `client_order` і `offer` на мить, імпорт у них не пише. Відкат образу таблиці лишає, старий код їх не читає; на старому образі видане підтвердження на екрані не видно, але воно в базі. Нових змінних немає. До першого підтвердження адмін вводить наступний номер серії `order_confirmation`, якщо такі документи вже видавали. Підтвердження без фото, близько 25 КБ. Після відновлення з дампу звірити рядки обох таблиць у `deploy/counts.sql`.
- `comparison_offers` (2026-12-30, `lock_timeout` 5 с): колонка `price_comparison_item.is_paired` з типовим `true` (без переписування таблиці) і нова порожня таблиця `price_comparison_offer`; зовнішній ключ на мить блокує запис у `product_model`, як у попередній. Відкат образу все лишає: старий код показує рядок лише за парами, тобто прибране знову видно, додане ні, а товар, доданий окремо, стає рядком свого постачальника; вибір не губиться, крім рядків, які приберуть старим образом. Вводять це руками, тож після відновлення з дампу звірити рядки `price_comparison_offer` у `deploy/counts.sql`. Нових змінних немає.
- `search_journal_complete` (2026-12-09, `lock_timeout` 5 с): дві nullable-колонки `search_journal` без DEFAULT (`is_complete`, `left_out_lists`) рядків не переписують; CHECK один раз читає рядки журналу (щонайбільше 90 днів пошуків, фото не читаються) під блокуванням таблиці на мить, запис журналу й читання пошуку оцінкою в цей час чекають. Не дочекалась блокування за 5 с (пакет чистки журналу): відкочується й лишається позначеною як невдала, далі за «Коли міграція впала» з назвою `20261209151645_search_journal_complete` і деплой знову. Відкат на попередній образ з `--skip-migrate` колонок не чіпає: він їх не читає й не пише, його рядки мають NULL в обох (docs/integrations.md, «Журнал пошуків»).
- `own_product_details` (етап 9) ставить зовнішній ключ на `category`, тож під час деплою не запускати `categories:sync`. Сортування «за назвою» на «Нашому складі» бере ICU-колацію `uk-x-icu` з образу БД; перевірка лише читанням: `SELECT collname FROM pg_collation WHERE collname = 'uk-x-icu';` (один рядок).
- `embedding_halfvec` (2026-12-28, не additive, рішення власника): переписує `photo_embedding` і `text_embedding` у `halfvec` через нові таблиці й видаляє старі; кроки, перевірка й відкат у «Вектори в половинній точності». Блокування: запис векторів чекає всю міграцію, пошук лише мить на заміну назв (не довше 15 с, інакше міграція відкочується).
- `*_search_index_*` будують індекси HNSW (`CREATE INDEX CONCURRENTLY`); на мільйонах векторів такий індекс будувати окремо від деплою. Нова модель ембедінгів: спершу реліз з її індексами, потім `embed` з нею, тоді індекс будується на порожньому наборі.
- `text_index_build_params` і `text_index_rebuild` (2026-12-09): індекс текстів Gemini отримує `ef_construction` 200 (`ALTER INDEX` чекає транзакцій, що читають `text_embedding`, не довше `lock_timeout` 5 с) і перебудовується `REINDEX INDEX CONCURRENTLY`; поки новий індекс не готовий, пошук іде старим, ембедінги пишуть далі. Локально 42 с на 26 тис. текстів зі стандартними `maintenance_work_mem` 64 МБ і `/dev/shm` 64 МБ. Перша впала на `lock_timeout`: `prisma migrate resolve --rolled-back 20261209000000_text_index_build_params` і деплой знову. Друга впала: поруч INVALID-індекс `text_embedding_gemini_1536_hnsw_ccnew` (`_ccnew1` після повтору; старий індекс робочий) чи `text_embedding_gemini_1536_hnsw_ccold` (новий уже робочий під старою назвою); `DROP INDEX CONCURRENTLY` його, `prisma migrate resolve --rolled-back 20261209000001_text_index_rebuild` і деплой знову. Поки міграція позначена невдалою, старт контейнера `app` падає (`migrate deploy` у його команді), тож не перезапускати його до `resolve`. Після деплою перевірка досяжності («Ручні задачі») і стан індексів (лише читає): очікується один робочий `text_embedding_gemini_1536_hnsw` з `{ef_construction=200}` і жодного `_ccnew` чи `_ccold`:
```bash
cd /var/www/projects/promo-match && pm exec -T -e PGOPTIONS='-c default_transaction_read_only=on' db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -c "SELECT c.relname, i.indisvalid, c.reloptions FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE i.indrelid = '"'"'text_embedding'"'"'::regclass ORDER BY c.relname"'
```
- Застосунок працює під користувачем, що створив БД (власник схеми). Окремий користувач з меншими правами додається, коли проєкт цього потребує; запис у docs/decisions.md.

## Застосунок за Traefik
- Лише HTTPS: cookie сесії має `Secure`, без TLS вхід не тримається (`tls=true` у мітках).
- Запис DNS через проксі Cloudflare: режим SSL у Cloudflare Full (strict), бо Traefik має власний сертифікат від resolver-а `cf`, а маршрут є лише на `websecure`. Адреса клієнта приходить у `CF-Connecting-IP`: ліміти спроб на адресу беруть її лише з'єднання з діапазонів Cloudflare (`src/auth/client-ip.ts`, список з cloudflare.com/ips-v4 і ips-v6 станом на 2026-11-07, той самий, що в gps_crm). Cloudflare міняє список раз на роки; новий діапазон, якого немає в коді, означає лише спільний ліміт для людей за ним: коли вхід дає 429 багатьом людям одразу, звірити список з cloudflare.com/ips-v4 і ips-v6. Лог запитів і далі пише `remoteAddress` вузла Cloudflare, не адресу людини.
- Заголовки безпеки (HSTS, nosniff, заборона iframe, referrer policy, CSP) ставить Traefik мітками в docker-compose.yml. Для Telegram Mini App рядок `frameDeny` і `frame-ancestors` у CSP прибрати.
- CSP з 2026-11-07 (рішення власника, до відкриття менеджерам): скрипти, стилі й запити лише з самого застосунку; фото ще з https (CDN постачальників напряму), `blob:` і `data:` для вставленого фото; без `object`, `base`, чужих форм і iframe. Перевірено локально на продакшн-збірці з тим самим заголовком: вхід, пошук з фото 6 постачальників (CDN і проксі `/api/photos/`), вставлене фото, свої товари, «Постачальники», `/invite`, у консолі порушень немає. Новий постачальник з фото не з https чи скрипт Cloudflare на сторінці (Rocket Loader, Web Analytics, JS detections) CSP заблокує: видно в консолі браузера як `violates the following Content Security Policy directive`. У проді 2026-11-07 (сторінка входу, без входу) заголовки CSP, HSTS, nosniff, `X-Frame-Options` і referrer policy є, сторінка працює; Cloudflare вставляє скрипт Web Analytics `static.cloudflareinsights.com/beacon.min.js`, і CSP його блокує: застосунок працює, аналітика Cloudflare для домену ні.
- Зовнішній моніторинг ставити на `https://<APP_DOMAIN>/ready`: він повертає 503, коли БД не відповідає, а `/health` лише показує, що процес живий.
- Посилання запрошень мають вигляд `https://<домен>/invite#<токен>` (скидання `/reset#<токен>`): токен після `#` у лог Traefik не потрапляє.
- Екран (етап 6, пакет `web-erp/` на кіті erp-ui; старий `web/` прибрано 2026-11-27) застосунок віддає на `/` з `dist/web-erp`, з тими самими заголовками й CSP; окремого шляху `/new/` немає. Тому збірка не вбудовує файли в CSS як `data:` (`assetsInlineLimit: 0` у `web-erp/vite.config.ts`: шрифти CSP пускає лише з застосунку), zod кіта працює без перевірки `eval` (`jitless`), а Base UI не вставляє власних `<style>` (`CSPProvider disableStyleElements`, обидва в `web-erp/src/main.tsx`; його єдине правило лежить у `web-erp/src/index.css`). Перевірено 2026-11-26 на локальній збірці з тим самим заголовком і `report-uri`: вхід, сторінки посилань, усі розділи, відкриті списки й меню, жодного порушення. Пошук і картка (крок 8) там само 2026-11-26: пошук, картки з фото постачальників, поле фото, відкриті списки, форма прив'язки до свого товару, жодного порушення. Після перемикання на `/` 2026-11-27 там само: вхід, усі розділи, пошук за артикулом з картками, жодного порушення. Образ: стадія збірки ставить увесь workspace pnpm (і `web-erp/`), стадія залежностей лише сервер (`--filter promo-match`), тож пакети екрана в робочий образ не йдуть.
- Фото Makito app бере з токеном (`MAKITO_CLIENT_ID`, `MAKITO_CLIENT_SECRET`), фото Macma й Easy Gifts з архівів ZIP на `data.promotray.de`: потрібен лише вихід в інтернет. Фото Easy Gifts, яких немає в архіві, з 2026-12-09 беруться із сервера фото бренду з логіном клієнта: `EASYGIFTS_IMAGES_URL` у `.env` на сервері (вигляд у `.env.example`, значення вводить власник), його читають і app, і worker через `env_file`; після додавання змінної перезапустити app (worker бере `.env` на кожному запуску). Без змінної ці фото не імпортуються, як до 2026-12-09; зі змінною іншого вигляду app стартує без них і пише помилку в лог, а worker зупиняється з кодом 78.
