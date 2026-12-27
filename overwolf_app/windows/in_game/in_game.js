let bgWindow = overwolf.windows.getMainWindow();

// Логгер окна трея: пишем в общий лог-стор (вкладка "Логи" в десктопе),
// а не только в dev console.
function owLog(level, args) {
    let text = Array.from(args).map(a => {
        if (typeof a === 'object' && a !== null) {
            try { return JSON.stringify(a); } catch (e) { return String(a); }
        }
        return String(a);
    }).join(' ');
    try {
        if (bgWindow && bgWindow.appLogs) {
            bgWindow.appLogs.push(`[${new Date().toLocaleTimeString()}][${level}][IN_GAME] ${text}`);
            if (bgWindow.appLogs.length > 1000) bgWindow.appLogs.shift();
        }
    } catch (e) {}
    if (level === 'ERROR') console.error('[IN_GAME]', text);
    else console.log('[IN_GAME]', text);
}

// Перехват JS-ошибок окна трея, чтобы краши рендера были видны в логах.
window.addEventListener('error', function(ev) {
    owLog('ERROR', ['JS_ERROR', `${ev.message} @ ${ev.filename}:${ev.lineno}:${ev.colno}`]);
});
window.addEventListener('unhandledrejection', function(ev) {
    let reason = ev.reason;
    let msg = (reason && reason.stack) ? reason.stack : (reason && reason.message ? reason.message : String(reason));
    owLog('ERROR', ['PROMISE_REJECT', msg]);
});

overwolf.windows.onMessageReceived.addListener((message) => {
    if (message.id === "update_data") {
        renderUI(message.content);
    }
});

const imageCache = {};
const imageCacheTs = {};
const ICON_NOT_FOUND_TTL = 5 * 60 * 1000; // промах кэшируем не навсегда: новые иконки подхватятся без перезапуска

function applyHeroImage(element, heroName) {
    if (!heroName) return;
    let formatted = (bgWindow && bgWindow.marvelLogic ? bgWindow.marvelLogic.heroIconName(heroName) : heroName.toLowerCase().trim().replace(/\s*\&\s*/g, ' ').replace(/\(([^)]+)\)/g, ' $1').replace(/[^\w-]+/g, ' ').trim().replace(/[\s-]+/g, '_'));
    let localUrl = `../../resources/heroes_icons/${formatted}.png`;
    let githubUrl = `https://raw.githubusercontent.com/Sankyuubigan/rivals_counter_peaks/master/overwolf_app/resources/heroes_icons/${formatted}.png`;

    function setFallback() {
        element.style.backgroundImage = 'none';
        if (!element.querySelector('.hero-fallback-text')) {
            let span = document.createElement('span');
            span.className = 'hero-fallback-text';
            span.innerText = heroName.substring(0, 5).toUpperCase();
            element.appendChild(span);
        }
    }

    function tryNext(urls, i = 0) {
        if (i >= urls.length) {
            imageCache[heroName] = 'not_found';
            imageCacheTs[heroName] = Date.now();
            setFallback();
            return;
        }
        let img = new Image();
        img.onload = () => {
            imageCache[heroName] = urls[i];
            element.style.backgroundImage = `url('${urls[i]}')`;
        };
        img.onerror = () => tryNext(urls, i + 1);
        img.src = urls[i];
    }

    if (imageCache[heroName] === 'not_found') {
        if (Date.now() - (imageCacheTs[heroName] || 0) < ICON_NOT_FOUND_TTL) {
            setFallback();
            return;
        }
        delete imageCache[heroName];
    } else if (imageCache[heroName]) {
        element.style.backgroundImage = `url('${imageCache[heroName]}')`;
        return;
    }

    element.style.backgroundImage = `url('${localUrl}')`;
    let img = new Image();
    img.onload = () => { imageCache[heroName] = localUrl; };
    img.onerror = async () => {
        // Имя файла могло разойтись с именем героя в базе: спрашиваем индекс
        // иконок (index.json), который пишет build_scripts/update_icons_from_tiermaker.py.
        let urls = [];
        try {
            let file = (bgWindow && bgWindow.marvelLogic && bgWindow.marvelLogic.resolveHeroIcon)
                ? await bgWindow.marvelLogic.resolveHeroIcon(heroName) : null;
            if (file && file !== `${formatted}.png`) {
                urls.push(`../../resources/heroes_icons/${file}`);
                urls.push(`https://raw.githubusercontent.com/Sankyuubigan/rivals_counter_peaks/master/overwolf_app/resources/heroes_icons/${file}`);
            }
        } catch (e) {
            console.warn('[ICON] индекс иконок недоступен:', e);
        }
        urls.push(githubUrl);
        tryNext(urls);
    };
    img.src = localUrl;
}

function applyMapImage(element, mapName) {
    if (!mapName) {
        element.style.backgroundImage = 'none';
        return;
    }
    let imgName = mapName.toUpperCase();
    let localUrl = `../../resources/maps/${imgName}.png`;
    let githubUrl = `https://raw.githubusercontent.com/Sankyuubigan/rivals_counter_peaks/master/overwolf_app/resources/maps/${imgName}.png`;

    if (imageCache['MAP_' + mapName] === 'not_found') {
        element.style.backgroundImage = 'none';
        return;
    } else if (imageCache['MAP_' + mapName]) {
        element.style.backgroundImage = `url('${imageCache['MAP_' + mapName]}')`;
        return;
    }

    element.style.backgroundImage = `url('${localUrl}')`;
    let img = new Image();
    img.onload = () => { imageCache['MAP_' + mapName] = localUrl; };
    img.onerror = () => {
        let imgGit = new Image();
        imgGit.onload = () => { 
            imageCache['MAP_' + mapName] = githubUrl; 
            element.style.backgroundImage = `url('${githubUrl}')`; 
        };
        imgGit.onerror = () => { 
            imageCache['MAP_' + mapName] = 'not_found'; 
            element.style.backgroundImage = 'none'; 
        };
        imgGit.src = githubUrl;
    };
    img.src = localUrl;
}

function getHeroRole(heroName) {
    if (!bgWindow || !bgWindow.marvelLogic || !bgWindow.marvelLogic.heroRoles) return null;
    let roles = bgWindow.marvelLogic.heroRoles;
    for (let role in roles) {
        if (roles[role].includes(heroName)) return role.toLowerCase();
    }
    return null;
}

function createHeroIcon(name, rating = null, isEffective = false, isAlly = false, teamupAlly = null) {
    let div = document.createElement('div');
    div.className = 'hero-icon';
    
    let role = getHeroRole(name);
    if (role) div.classList.add(`role-${role}`);
    
    applyHeroImage(div, name);
    
    if (isAlly) {
        let badge = document.createElement('div');
        badge.className = 'status-badge status-ally';
        badge.innerText = '✓';
        div.appendChild(badge);
    } else if (isEffective) {
        let badge = document.createElement('div');
        badge.className = 'status-badge status-priority';
        badge.innerText = '!';
        div.appendChild(badge);
    }
    
    let showRating = localStorage.getItem('showRating') === 'true';
    if (rating !== null && showRating) {
        let rBadge = document.createElement('div');
        rBadge.className = 'rating-badge';
        rBadge.innerText = Math.round(rating);
        div.appendChild(rBadge);
    }

    // Мини-иконка союзника из активного избранного тимапа (слева-внизу)
    if (teamupAlly) {
        let mini = document.createElement('div');
        mini.className = 'teamup-mini-icon';
        applyHeroImage(mini, teamupAlly);
        mini.title = 'Тимап с: ' + teamupAlly;
        div.appendChild(mini);
    }
    return div;
}

function renderUI(data) {
    owLog('INFO', ['Получены данные трея:', {
        map: data.map,
        enemies: (data.enemy_heroes || []).length,
        allies: (data.ally_heroes || []).length,
        banned: (data.banned_heroes || []).length
    }]);
    document.getElementById('lbl-allies').innerText = getTranslation('tray_allies');
    document.getElementById('lbl-enemies').innerText = getTranslation('tray_enemies');
    
    let mapContainer = document.getElementById('map-box-container');
    let mapWarning = document.getElementById('map-not-found-warning');
    
    document.getElementById('map-name').innerText = data.map || getTranslation('tray_waiting');

    if (data.map) {
        applyMapImage(mapContainer, data.map);
        
        if (data.is_map_effective) {
            mapContainer.classList.add('map-box-active');
            mapWarning.style.display = 'none';
        } else {
            mapContainer.classList.remove('map-box-active');
            mapWarning.style.display = 'block';
            mapWarning.innerText = getTranslation('map_not_found');
        }
    } else {
        mapContainer.style.backgroundImage = 'none';
        mapContainer.classList.remove('map-box-active');
        mapWarning.style.display = 'none';
    }

    let alliesList = document.getElementById('allies-list');
    alliesList.innerHTML = '';
    data.ally_heroes.forEach(h => alliesList.appendChild(createHeroIcon(h)));

    let enemiesList = document.getElementById('enemies-list');
    enemiesList.innerHTML = '';
    data.enemy_heroes.forEach(h => enemiesList.appendChild(createHeroIcon(h)));

    let countersList = document.getElementById('counters-list');
    countersList.innerHTML = '';
    
    let hideAllies = localStorage.getItem('hideAllies') === 'true';
    let priorityFirst = localStorage.getItem('priorityFirst') === 'true';
    let favoriteTeamups = JSON.parse(localStorage.getItem('favoriteTeamups') || '[]');
    // Мой герой (is_local): он в списке союзников, но для тимапов НЕ тиммейт —
    // если я переключусь на рекомендованного героя, моего героя в команде не будет.
    let myHero = data.my_hero || null;

    let countersScores = Object.assign({}, data.counter_scores);

    let boostedMap = {};
    if (favoriteTeamups.length > 0 && bgWindow.marvelLogic && bgWindow.marvelLogic.applyFavoriteTeamupBonus) {
        countersScores = bgWindow.marvelLogic.applyFavoriteTeamupBonus(
            countersScores, data.ally_heroes, favoriteTeamups, myHero
        );
    }
    if (favoriteTeamups.length > 0 && bgWindow.marvelLogic && bgWindow.marvelLogic.getFavoriteTeamupBoosts) {
        boostedMap = bgWindow.marvelLogic.getFavoriteTeamupBoosts(data.ally_heroes, favoriteTeamups, myHero);
    }

    let counters = Object.entries(countersScores).sort((a, b) => b[1] - a[1]);
    
    if (hideAllies) {
        counters = counters.filter(([hero, score]) => !data.ally_heroes.includes(hero) && hero !== myHero);
    }

    if (data.banned_heroes && data.banned_heroes.length > 0) {
        counters = counters.filter(([hero, score]) => !data.banned_heroes.includes(hero));
    }

    if (priorityFirst) {
        counters.sort((a, b) => {
            let aPrior = data.effective_team.includes(a[0]) ? 1 : 0;
            let bPrior = data.effective_team.includes(b[0]) ? 1 : 0;
            return bPrior - aPrior;
        });
    }

    counters.forEach(([hero, score]) => {
        let isAlly = data.ally_heroes.includes(hero) || hero === myHero;
        let isEffective = data.effective_team.includes(hero);
        
        if (score > 0 || isEffective || isAlly) {
            let teamupAlly = boostedMap[hero] || (bgWindow.marvelLogic && bgWindow.marvelLogic.normalizeHeroName ? boostedMap[bgWindow.marvelLogic.normalizeHeroName(hero)] : null);
            countersList.appendChild(createHeroIcon(hero, score, isEffective, isAlly, teamupAlly));
        }
    });
    scheduleFit();
}

if (bgWindow && bgWindow.latestData) {
    owLog('INFO', ['Инициализация с данными из background (окно создано после начала матча).']);
    renderUI(bgWindow.latestData);
}

let tw = parseInt(localStorage.getItem('trayWidth')) || 800;

function fitTrayHeight() {
    let container = document.getElementById('tray-container');
    if (!container) return;
    let h = Math.ceil(container.getBoundingClientRect().height) + 2;
    overwolf.windows.getCurrentWindow(res => {
        if (res.window.width !== tw || res.window.height !== h) {
            overwolf.windows.changeSize(res.window.id, tw, h, (cr) => {
                if (cr && cr.success === false) {
                    owLog('ERROR', ['changeSize трея:', cr.error || JSON.stringify(cr)]);
                }
            });
        }
    });
}

let _fitTimer = null;
function scheduleFit() {
    if (_fitTimer) clearTimeout(_fitTimer);
    _fitTimer = setTimeout(fitTrayHeight, 50);
}