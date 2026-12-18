import glob
import hashlib
import json
import os
import re
import time
import urllib.parse
import logging
import requests

logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(levelname)s - %(message)s',
    handlers=[
        logging.FileHandler("scraper_tiermaker.log", encoding='utf-8'),
        logging.StreamHandler()
    ]
)
logger = logging.getLogger("tiermaker_icons")

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
# Манифест сопоставления: id иконки на TierMaker -> имя героя в базе.
# TierMaker не отдаёт имена (в API только src+id), а id у иконки стабилен,
# поэтому именно id — надёжный ключ вместо порядка в карусели.
MANIFEST_PATH = os.path.join(SCRIPT_DIR, "tiermaker_hero_ids.json")
DB_DIR = os.path.join(PROJECT_ROOT, "overwolf_app", "database", "stats")
ICONS_DIR = os.path.join(PROJECT_ROOT, "overwolf_app", "resources", "heroes_icons")

TIERMAKER_TEMPLATE_URL = "https://tiermaker.com/create/marvel-rivals---all-heroes---including-moon-knight-2053"
TIERMAKER_TEMPLATE_SLUG = "marvel-rivals---all-heroes---including-moon-knight-2053"
TIERMAKER_DEFAULT_VARIATION = "3297493"
TIERMAKER_DEFAULT_LAST_EDITED = "2026-08-06 20:37:31"

TIERMAKER_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Referer': TIERMAKER_TEMPLATE_URL
}

ROLE_ORDER = ["Vanguard", "Duelist", "Strategist"]

# Автор шаблона на TierMaker подписал иконку без "The", поэтому герой сортируется как "Punisher".
SORT_KEY_OVERRIDES = {
    "The Punisher": "Punisher",
}


def fetch_tiermaker_config():
    """Достает dateLastEdited и variation из HTML страницы шаблона (с фоллбэком на хардкод)."""
    try:
        resp = requests.get(TIERMAKER_TEMPLATE_URL, headers=TIERMAKER_HEADERS, timeout=30)
        html = resp.text
        m = re.search(r'dateLastEdited\s*=\s*"([^"]+)"', html)
        last_edited = m.group(1) if m else TIERMAKER_DEFAULT_LAST_EDITED
        m = re.search(r'tierSystem\.initList\(\s*"",\s*"[^"]+",\s*"(\d+)"\s*\)', html)
        variation = m.group(1) if m else TIERMAKER_DEFAULT_VARIATION
        logger.info(f"TierMaker config: lastEdited={last_edited}, variation={variation}")
        return last_edited, variation
    except Exception as e:
        logger.warning(f"Не удалось спарсить конфиг со страницы TierMaker ({e}), беру дефолтный.")
        return TIERMAKER_DEFAULT_LAST_EDITED, TIERMAKER_DEFAULT_VARIATION


def get_tiermaker_items():
    """Запрашивает API TierMaker и возвращает список {id, src} в порядке карусели шаблона."""
    last_edited, variation = fetch_tiermaker_config()
    api_url = (
        f"https://tiermaker.com/api/?type=templates-v2"
        f"&id={TIERMAKER_TEMPLATE_SLUG}"
        f"&lastEdited={urllib.parse.quote(last_edited)}"
        f"&variation={variation}"
    )
    logger.info(f"TierMaker API: {api_url}")
    resp = requests.get(api_url, headers=TIERMAKER_HEADERS, timeout=30)
    resp.raise_for_status()
    data = resp.json()

    items = []
    for entry in data[1:]:  # data[0] — имя/путь набора
        if isinstance(entry, dict):
            items.append({'id': entry.get('id'), 'src': entry.get('src')})
        else:
            items.append({'id': len(items) + 1, 'src': entry})
    logger.info(f"TierMaker: получено {len(items)} иконок.")
    return items


def get_db_heroes():
    """Читает роли героев из актуальной базы stats (latest.json -> current -> stats файл)."""
    latest_path = os.path.join(DB_DIR, "latest.json")
    current_name = None
    if os.path.exists(latest_path):
        with open(latest_path, encoding="utf-8") as f:
            current_name = json.load(f).get("current")

    stats_path = os.path.join(DB_DIR, current_name) if current_name else None
    if not stats_path or not os.path.exists(stats_path):
        matches = sorted(glob.glob(os.path.join(DB_DIR, "marvel_rivals_stats_*.json")))
        stats_path = matches[-1] if matches else None

    if not stats_path:
        raise FileNotFoundError(f"Не найден stats-файл базы в {DB_DIR}")

    with open(stats_path, encoding="utf-8") as f:
        data = json.load(f)
    heroes = {name: h.get("role") for name, h in data["heroes"].items()}
    logger.info(f"База: {os.path.basename(stats_path)} — героев с ролями: {len(heroes)}")
    return heroes


def build_ordered_names(heroes):
    """Группирует героев по ролям (Vanguard -> Duelist -> Strategist) и сортирует по алфавиту."""
    by_role = {role: [] for role in ROLE_ORDER}
    unknown = []
    for name, role in heroes.items():
        if role in by_role:
            by_role[role].append(name)
        else:
            unknown.append(name)

    ordered = []
    for role in ROLE_ORDER:
        ordered.extend(sorted(by_role[role], key=lambda n: SORT_KEY_OVERRIDES.get(n, n)))
    if unknown:
        logger.warning(f"Герои без/с неизвестной ролью (добавлены в конец): {unknown}")
        ordered.extend(sorted(unknown, key=lambda n: SORT_KEY_OVERRIDES.get(n, n)))
    return ordered


def hero_icon_name(hero_name):
    """Порт heroIconName из logic.js:143 — имя файла как в overwolf_app/resources/heroes_icons."""
    if not hero_name:
        return ""
    formatted = hero_name.lower().strip()
    formatted = re.sub(r'\s*&\s*', ' ', formatted)
    formatted = re.sub(r'\(([^)]+)\)', r' \1', formatted)
    formatted = re.sub(r'[^\w-]+', ' ', formatted).strip()
    formatted = re.sub(r'[\s-]+', '_', formatted)
    return formatted


def item_upload_ts(item):
    """Unix-время загрузки иконки на TierMaker (из имени файла zzzzz-<ts>...)."""
    m_ = re.search(r'zzzzz-(\d{10})', item.get('src') or '')
    return int(m_.group(1)) if m_ else 0


def drop_extra_items(items, n_extra):
    """Убирает иконки героев, которых ещё нет в базе.

    Карусель шаблона отсортирована так же, как build_ordered_names, поэтому
    иконка нового героя встаёт на своё алфавитное место и сдвигает все
    последующие — позиционное сопоставление ломается. Новый герой = самая
    свежая загрузка на TierMaker, поэтому лишними считаем n_extra иконок
    с максимальным временем загрузки.

    Возвращает (оставшиеся items, [(индекс, item), ...] выкинутых).
    """
    if n_extra <= 0:
        return items, []
    ranked = sorted(range(len(items)), key=lambda i: item_upload_ts(items[i]), reverse=True)
    extra_idx = set(ranked[:n_extra])
    kept = [it for i, it in enumerate(items) if i not in extra_idx]
    dropped = [(i, items[i]) for i in sorted(extra_idx)]
    return kept, dropped


def load_manifest():
    """Читает манифест id -> герой. Пустой dict, если файла ещё нет."""
    if not os.path.exists(MANIFEST_PATH):
        return {}
    try:
        with open(MANIFEST_PATH, encoding='utf-8') as f:
            data = json.load(f)
        return {str(k): v for k, v in data.items()}
    except Exception as e:
        logger.warning(f"Не удалось прочитать манифест {MANIFEST_PATH} ({e}). Строю заново.")
        return {}


def save_manifest(manifest):
    """Пишет манифест, сортируя по числовому id (чтобы диффы были читаемыми)."""
    ordered = {k: manifest[k] for k in sorted(manifest, key=lambda x: int(x) if x.isdigit() else 0)}
    with open(MANIFEST_PATH, 'w', encoding='utf-8') as f:
        json.dump(ordered, f, ensure_ascii=False, indent=2)
        f.write('\n')


def build_manifest_positional(items, names):
    """Bootstrap манифеста: сопоставляет иконки с героями по порядку карусели.

    Нужен только один раз — когда манифеста ещё нет. Лишние иконки (герои,
    которых нет в базе) отбрасываются по времени загрузки.
    """
    if len(items) > len(names):
        n_extra = len(items) - len(names)
        items, dropped = drop_extra_items(items, n_extra)
        logger.warning(
            f"TierMaker опережает базу: иконок {len(items) + n_extra}, героев {len(names)}. "
            f"Пропускаю {n_extra} иконок героев, которых ещё нет в базе:"
        )
        for idx, it in dropped:
            logger.warning(f"  позиция {idx + 1}, id={it.get('id')}, src={it.get('src')}")
    if len(items) != len(names):
        logger.error(
            f"НЕСОВПАДЕНИЕ КОЛИЧЕСТВА: база {len(names)} героев, TierMaker {len(items)} иконок. "
            "Построить манифест по порядку нельзя. Выход."
        )
        return {}
    return {str(it['id']): name for it, name in zip(items, names)}


def match_by_manifest(items, names, manifest):
    """Сопоставляет иконки с героями по id из манифеста (порядок не важен).

    Возвращает (pairs [(item, name)], незнакомые иконки, герои без иконки).
    """
    known = set(names)
    pairs, unknown, used = [], [], set()
    for it in items:
        name = manifest.get(str(it['id']))
        if name and name in known:
            pairs.append((it, name))
            used.add(name)
        else:
            unknown.append(it)
    missing = [n for n in names if n not in used]
    return pairs, unknown, missing


def heal_pending(manifest, unknown_items, missing_heroes):
    """Привязывает единственную безымянную иконку к единственному герою без иконки.

    Так выглядит штатное появление нового героя: на TierMaker добавили иконку,
    в базе появился герой. Возвращает (manifest, (item, name) | None).
    """
    pending = [it for it in unknown_items if manifest.get(str(it['id'])) is None]
    if len(pending) == 1 and len(missing_heroes) == 1:
        it, name = pending[0], missing_heroes[0]
        manifest[str(it['id'])] = name
        return manifest, (it, name)
    return manifest, None


def deployed_icon_hashes():
    """sha256 -> имя файла для уже задеплоенных иконок (эталон для сверки сдвига)."""
    result = {}
    if not os.path.isdir(ICONS_DIR):
        return result
    for fn in os.listdir(ICONS_DIR):
        if not fn.lower().endswith('.png'):
            continue
        try:
            with open(os.path.join(ICONS_DIR, fn), 'rb') as f:
                result[hashlib.sha256(f.read()).hexdigest()] = fn
        except OSError:
            continue
    return result


def write_icon_index():
    """Пишет index.json: нормализованное имя -> файл иконки.

    Приложение берёт этот индекс, когда точное имя файла не совпало с именем
    героя в базе (переименование, "The", скобки и т.п.). Пары не хардкодятся:
    индекс собирается из фактического содержимого папки.
    """
    if not os.path.isdir(ICONS_DIR):
        return
    icons = {}
    for fn in sorted(os.listdir(ICONS_DIR)):
        if not fn.lower().endswith('.png') or fn.startswith('_new_'):
            continue
        icons[hero_icon_name(os.path.splitext(fn)[0])] = fn
    path = os.path.join(ICONS_DIR, 'index.json')
    with open(path, 'w', encoding='utf-8') as f:
        json.dump({'icons': icons}, f, ensure_ascii=False, indent=2, sort_keys=True)
        f.write('\n')
    logger.info(f"Индекс иконок обновлён: {path} ({len(icons)} шт.)")


def fetch_icon_bytes(item):
    """Скачивает иконку и возвращает её содержимое (без записи на диск)."""
    src = item['src']
    if src.startswith('//'):
        src = 'https:' + src
    elif src.startswith('/'):
        src = 'https://tiermaker.com' + src
    resp = requests.get(src, headers=TIERMAKER_HEADERS, timeout=30)
    resp.raise_for_status()
    return resp.content


def main(force=False, rebuild_manifest=False):
    items = get_tiermaker_items()
    if not items:
        logger.error("TierMaker: иконки не получены. Выход.")
        return

    heroes = get_db_heroes()
    names = build_ordered_names(heroes)

    manifest = {} if rebuild_manifest else load_manifest()
    if not manifest:
        logger.info("Манифест id -> герой отсутствует, строю по порядку карусели (bootstrap).")
        manifest = build_manifest_positional(items, names)
        if not manifest:
            return
        save_manifest(manifest)
        logger.info(f"Манифест сохранён: {MANIFEST_PATH} ({len(manifest)} записей)")

    pairs, unknown_items, missing_heroes = match_by_manifest(items, names, manifest)

    # Новые иконки (герой ещё не вышел или не попал в базу): запоминаем id
    # в манифесте, чтобы привязка не зависела от порядка в карусели.
    new_ids = [str(it['id']) for it in unknown_items if str(it['id']) not in manifest]
    if new_ids:
        for it in unknown_items:
            manifest.setdefault(str(it['id']), None)
        save_manifest(manifest)
        logger.info(f"Запомнил в манифесте новые иконки (id): {new_ids}")

    # Автолечение: ровно одна иконка без имени и ровно один герой без иконки —
    # значит на TierMaker добавили иконку этого героя. Связываем и запоминаем.
    manifest, healed = heal_pending(manifest, unknown_items, missing_heroes)
    if healed:
        it, name = healed
        save_manifest(manifest)
        logger.info(f"Иконка id={it['id']} привязана к герою '{name}' (записано в манифест).")
        # Иконка невышедшего героя уже лежит как _new_<id>.png — убираем дубль,
        # теперь у неё будет нормальное имя файла.
        stale = os.path.join(ICONS_DIR, f"_new_{it['id']}.png")
        if os.path.exists(stale):
            os.remove(stale)
            logger.info(f"Удалён временный {os.path.basename(stale)} (иконка получила имя героя).")
        pairs, unknown_items, missing_heroes = match_by_manifest(items, names, manifest)
    pending = [it for it in unknown_items if manifest.get(str(it['id'])) is None]

    if unknown_items:
        logger.warning(
            f"На TierMaker есть иконки героев, которых нет в базе ({len(unknown_items)} шт.) — "
            f"качаю их в heroes_icons как _new_<id>.png (на будущее): "
            f"{[it.get('id') for it in unknown_items]}"
        )
    if missing_heroes:
        logger.warning(f"Герои базы без иконки на TierMaker: {missing_heroes}")
    if not pairs:
        logger.error("Ни одна иконка не сопоставлена с героем базы. Выход.")
        return
    logger.info(f"Сопоставлено по id: {len(pairs)} иконок.")

    os.makedirs(ICONS_DIR, exist_ok=True)

    # Снимок боевой папки ДО записи: он же эталон для сверки сдвига.
    existing_local = set(os.listdir(ICONS_DIR)) if os.path.isdir(ICONS_DIR) else set()
    deployed = deployed_icon_hashes()

    # Иконки невышедших героев качаем на будущее: когда герой появится в базе,
    # автолечение выше привяжет id к имени и файл получит нормальное имя.
    for it in pending:
        out_path = os.path.join(ICONS_DIR, f"_new_{it['id']}.png")
        if not force and os.path.exists(out_path) and os.path.getsize(out_path) > 0:
            continue
        try:
            content = fetch_icon_bytes(it)
            with open(out_path, 'wb') as f:
                f.write(content)
            logger.info(f"Сохранена иконка невышедшего героя: {os.path.basename(out_path)} (id={it['id']})")
        except Exception as e:
            logger.error(f"Ошибка загрузки иконки id={it['id']} ({it.get('src')}): {e}")

    ok = skipped = errs = 0
    added = []
    shifted = []  # иконки, чьё содержимое принадлежит другому герою (сдвиг сопоставления)
    for i, (item, name) in enumerate(pairs):
        filename = f"{hero_icon_name(name)}.png"
        out_path = os.path.join(ICONS_DIR, filename)

        if not force and os.path.exists(out_path) and os.path.getsize(out_path) > 0:
            with open(out_path, 'rb') as f:
                content = f.read()
            status = "skip"
        else:
            try:
                content = fetch_icon_bytes(item)
                status = "ok"
            except Exception as e:
                logger.error(f"Ошибка загрузки {filename} ({item.get('src')}): {e}")
                errs += 1
                continue

        # Сверка с иконками боевой папки: если скачанная картинка совпадает
        # с иконкой ДРУГОГО героя — сопоставление разъехалось, писать нельзя.
        owner = deployed.get(hashlib.sha256(content).hexdigest())
        if owner and owner != filename:
            logger.error(
                f"РАСХОЖДЕНИЕ: иконка для '{name}' (id={item.get('id')}) совпадает с "
                f"иконкой '{owner}'. Файл не записан."
            )
            shifted.append((name, owner))
            errs += 1
            continue

        if status == "ok":
            with open(out_path, 'wb') as f:
                f.write(content)
            ok += 1
            logger.info(f"[{i+1}/{len(pairs)}] Сохранено: {filename} (id={item.get('id')})")
        else:
            skipped += 1
        if filename not in existing_local:
            added.append(filename)
        time.sleep(0.3)

    logger.info(f"=== ИТОГ: сохранено {ok}, пропущено (уже есть) {skipped}, ошибок {errs} ===")
    logger.info(f"Превью: герой -> файл (id иконки TierMaker)")
    for item, name in pairs:
        logger.info(f"  {name} -> {hero_icon_name(name)}.png (id={item.get('id')})")
    if added:
        logger.info(f"Новые файлы в heroes_icons: {added}")
    if shifted:
        logger.error(
            f"ВНИМАНИЕ: {len(shifted)} иконок не записаны из-за расхождения: {shifted}. "
            f"Проверь манифест {os.path.basename(MANIFEST_PATH)} или запусти с --rebuild-manifest."
        )

    write_icon_index()


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="Скачивание иконок героев с TierMaker с именами из базы")
    parser.add_argument("--force", action="store_true",
                        help="перезаписывать уже скачанные иконки в боевой папке")
    parser.add_argument("--rebuild-manifest", action="store_true",
                        help="пересобрать манифест id -> герой по порядку карусели TierMaker")
    args = parser.parse_args()
    main(force=args.force, rebuild_manifest=args.rebuild_manifest)
