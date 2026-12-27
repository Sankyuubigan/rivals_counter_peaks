class CounterpickLogic {
    constructor() {
        this.statsData = {};
        this.gameEntities = {};
        this.teamupsData =[];
        this.heroRoles = {};
        this.matchupsData = {};
        this.heroStatsData = {};
        this.allHeroes =[];
        this.availableMaps =[];
        this.SYNERGY_BONUS = 10.0;
        this.FAVORITE_TEAMUP_BONUS = 25.0;
        this.isReady = false;
    }

    async init() {
        try {
            // 1. СНАЧАЛА грузим словарь, чтобы узнать имя дефолтной базы
            const entitiesRes = await fetch('database/game_entities_dict.json');
            this.gameEntities = await entitiesRes.json();
            
            // Получаем имя базы данных из коробки
            const defaultDbFileName = this.gameEntities.default_db_file || 'stats.json';

            // 2. Проверяем, скачивал ли юзер что-то с Гитхаба
            const activeDbName = localStorage.getItem('active_db_name') || 'local';
            const savedDbs = JSON.parse(localStorage.getItem('saved_dbs') || '{}');
            
            let fullData;
            if (activeDbName !== 'local' && savedDbs[activeDbName]) {
                // Грузим пользовательскую скачанную базу
                fullData = savedDbs[activeDbName];
                console.log(`[DB] Загружена пользовательская база: ${activeDbName}`);
            }

            // Если выбранная БД недоступна (имя из localStorage указывает на
            // удалённый/нескачанный файл) — НЕ падаем, а грузим локальную
            // свежую базу (latest.json). Иначе приложение показывало бы
            // "базы нет" после удаления старого файла.
            if (!fullData) {
                // Грузим дефолтную базу из коробки.
                // Сначала пытаемся взять индекс latest.json (туда скрипт
                // сбора пишет имя самого свежего файла), иначе фолбэк на
                // default_db_file из game_entities_dict.json.
                let dbFileName = defaultDbFileName;
                try {
                    const latestRes = await fetch('database/stats/latest.json');
                    if (latestRes.ok) {
                        const latest = await latestRes.json();
                        if (latest && latest.current) dbFileName = latest.current;
                    }
                } catch (e) {
                    console.warn('[DB] latest.json недоступен, используем default_db_file');
                }
                const statsRes = await fetch(`database/stats/${dbFileName}`);
                if (!statsRes.ok) {
                    throw new Error(`Не удалось загрузить базу ${dbFileName} (HTTP ${statsRes.status})`);
                }
                fullData = await statsRes.json();
                console.log(`[DB] Загружена база из коробки: ${dbFileName}`);
            }

            this.statsData = fullData.heroes || {};
            this.teamupsData = fullData.teamups || [];
            this.allHeroes = Object.keys(this.statsData).sort();

            for (let hero of this.allHeroes) {
                let role = this.statsData[hero].role;
                if (role) {
                    if (!this.heroRoles[role]) this.heroRoles[role] =[];
                    this.heroRoles[role].push(hero);
                }

                this.matchupsData[hero] = this.statsData[hero].opponents ||[];

                let wrStr = this.statsData[hero].win_rate || "50%";
                let wr = parseFloat(wrStr.replace('%', '')) / 100;
                this.heroStatsData[hero] = { win_rate: wr };
            }

            let mapsSet = new Set();
            for (let hero of this.allHeroes) {
                let heroMaps = this.statsData[hero].maps || [];
                for (let m of heroMaps) {
                    if (m.map_name) mapsSet.add(this.resolveMapName(m.map_name));
                }
            }
            this.availableMaps = Array.from(mapsSet).sort();
            console.log(`[DB] Собрано уникальных карт: ${this.availableMaps.length}`, this.availableMaps);
            this.isReady = true;
        } catch (e) {
            console.error("Ошибка загрузки баз данных:", e);
        }
    }

    resolveMapName(rawName) {
        if (!rawName) return rawName;
        let lowerRaw = rawName.toLowerCase();
        
        if (this.gameEntities.map_filename_to_name) {
            for (let key in this.gameEntities.map_filename_to_name) {
                if (key.toLowerCase() === lowerRaw) {
                    return this.gameEntities.map_filename_to_name[key];
                }
            }
        }
        return rawName;
    }

    normalizeHeroName(name) {
        if (!name) return "";
        let normalized = name.toLowerCase();
        normalized = normalized.replace(/[_ ]*v\d+$/, '');
        normalized = normalized.replace(/_\d+$/, '');
        
        const suffixes =["_icon", "_template", "_small", "_left", "_right", "_horizontal", "_adv", "_padded"];
        for (let s of suffixes) {
            if (normalized.endsWith(s)) normalized = normalized.slice(0, -s.length);
        }
        normalized = normalized.replace(/[-_]+/g, ' ').trim();

        const aliases = {
            "bruce banner": "Hulk",
            "deadpool duelist": "Deadpool (Duelist)",
            "deadpool strategist": "Deadpool (Strategist)",
            "deadpool vanguard": "Deadpool (Vanguard)"
        };

        if (aliases[normalized]) {
            let canonical = aliases[normalized];
            let found = this.allHeroes.find(h => h.toLowerCase() === canonical.toLowerCase());
            return found || canonical;
        }

        let found = this.allHeroes.find(h => h.toLowerCase() === normalized);
        if (found) return found;

        let capitalized = normalized.split(' ').map(p => p ? p[0].toUpperCase() + p.slice(1) : '').join(' ');
        found = this.allHeroes.find(h => h === capitalized);
        return found || capitalized || name;
    }

    heroIconName(heroName) {
        if (!heroName) return "";
        let formatted = heroName.toLowerCase().trim();
        formatted = formatted.replace(/\s*\&\s*/g, ' ');
        formatted = formatted.replace(/\(([^)]+)\)/g, ' $1');
        formatted = formatted.replace(/[^\w-]+/g, ' ').trim();
        formatted = formatted.replace(/[\s-]+/g, '_');
        return formatted;
    }

    // Индекс иконок (resources/heroes_icons/index.json) — его пишет
    // build_scripts/update_icons_from_tiermaker.py из фактического содержимого папки.
    async heroIconIndex() {
        if (this._iconIndex) return this._iconIndex;
        if (!this._iconIndexPromise) {
            this._iconIndexPromise = fetch('resources/heroes_icons/index.json?t=' + Date.now())
                .then(r => r.ok ? r.json() : { icons: {} })
                .then(d => (this._iconIndex = (d && d.icons) || {}))
                .catch(() => (this._iconIndex = {}));
        }
        return this._iconIndexPromise;
    }

    // Ищет файл иконки, если имя файла не совпало с именем героя в базе.
    // Сначала точное совпадение, затем совпадение по набору слов без "the"
    // (Gorr ~ Gorr The God Butcher, The Punisher ~ Punisher). Хардкода пар нет.
    async resolveHeroIcon(heroName) {
        const key = this.heroIconName(heroName);
        if (!key) return null;
        const icons = await this.heroIconIndex();
        if (icons[key]) return icons[key];
        const tokens = key.split('_').filter(t => t && t !== 'the');
        if (!tokens.length) return null;
        let best = null, bestScore = 0;
        for (const [name, file] of Object.entries(icons)) {
            const other = name.split('_').filter(t => t && t !== 'the');
            if (!other.length) continue;
            const common = tokens.filter(t => other.includes(t)).length;
            // Делим на длину КОРОТКОГО имени: "Gorr" полностью входит в
            // "Gorr The God Butcher" (1.0), а "Doctor Doom" в "Doctor Strange" — 0.5.
            const score = common / Math.min(tokens.length, other.length);
            if (score > bestScore) { bestScore = score; best = file; }
        }
        return bestScore >= 0.75 ? best : null;
    }

    doesMapAffectScores(mapName) {
        if (!mapName) return false;
        let lowerMap = mapName.toLowerCase();
        
        for (let hero of this.allHeroes) {
            let heroData = this.statsData[hero];
            if (heroData && heroData.maps) {
                for (let m of heroData.maps) {
                    let dbMapName = this.resolveMapName(m.map_name);
                    if (dbMapName.toLowerCase() === lowerMap) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    getMapScore(heroName, mapName, minScore = 0, maxScore = 20) {
        let heroData = this.statsData[heroName];
        if (!heroData || !heroData.maps) return 0;

        let winRates =[];
        let targetMapWr = null;

        for (let m of heroData.maps) {
            let wr = parseFloat(m.win_rate.replace('%', ''));
            if (isNaN(wr)) continue;
            winRates.push(wr);
            
            let dbMapName = this.resolveMapName(m.map_name);
            if (dbMapName.toLowerCase() === mapName.toLowerCase()) {
                targetMapWr = wr;
            }
        }

        if (targetMapWr === null || winRates.length === 0) return 0;

        let minWr = Math.min(...winRates);
        let maxWr = Math.max(...winRates);

        if (minWr === maxWr) return minScore;

        let score = minScore + (targetMapWr - minWr) * (maxScore - minScore) / (maxWr - minWr);
        return Math.round(score * 100) / 100;
    }

    calculateTeamCounters(enemyTeam, isTierListCalc = false) {
        if (!enemyTeam || enemyTeam.length === 0) return[];
        let heroScores = {};

        for (let hero of this.allHeroes) {
            if (!isTierListCalc && enemyTeam.includes(hero)) continue;
            
            let totalDifference = 0;
            let foundMatchups = 0;
            let matchups = this.matchupsData[hero] ||[];

            for (let enemy of enemyTeam) {
                if (isTierListCalc && hero === enemy) continue;
                
                let matchup = matchups.find(m => m.opponent && m.opponent.toLowerCase() === enemy.toLowerCase());
                if (matchup) {
                    let diff = -parseFloat(matchup.difference.replace('%', ''));
                    if (!isNaN(diff)) {
                        totalDifference += diff;
                        foundMatchups++;
                    }
                }
            }

            if (foundMatchups > 0) {
                heroScores[hero] = totalDifference / foundMatchups;
            }
        }
        return Object.entries(heroScores).sort((a, b) => b[1] - a[1]);
    }

    absoluteWithContext(scoresTuples) {
        let originalScores =[];
        for (let [hero, score] of scoresTuples) {
            let overallWinrate = this.heroStatsData[hero] ? this.heroStatsData[hero].win_rate * 100 : 50.0;
            let contextFactor = overallWinrate / 50.0;
            let absoluteScore = (100 + score) * contextFactor;
            originalScores.push([hero, absoluteScore]);
        }

        if (originalScores.length === 0) return {};

        let values = originalScores.map(s => s[1]);
        let minScore = Math.min(...values);
        let maxScore = Math.max(...values);

        let finalScores = {};
        for (let [hero, originalScore] of originalScores) {
            if (maxScore === minScore) {
                finalScores[hero] = 50.5;
            } else {
                let displayScore = (originalScore - minScore) / (maxScore - minScore) * 99 + 1;
                finalScores[hero] = displayScore;
            }
        }
        return finalScores;
    }

    selectOptimalTeam(sortedScoresObj) {
        let sortedHeroes = Object.entries(sortedScoresObj).sort((a, b) => b[1] - a[1]);
        if (sortedHeroes.length === 0) return[];

        let vanguards =[], duelists = [], strategists = [];
        
        for (let [hero, score] of sortedHeroes) {
            let role = null;
            for (let r in this.heroRoles) {
                if (this.heroRoles[r].includes(hero)) { role = r; break; }
            }
            if (role === "Vanguard") vanguards.push([hero, score]);
            else if (role === "Duelist") duelists.push([hero, score]);
            else if (role === "Strategist") strategists.push([hero, score]);
        }

        let bestTeam =[];
        let bestScore = -Infinity;

        for (let v = 1; v <= 4; v++) {
            for (let s = 2; s <= 3; s++) {
                let d = 6 - v - s;
                if (d >= 0 && vanguards.length >= v && strategists.length >= s && duelists.length >= d) {
                    let teamCandidates =[
                        ...vanguards.slice(0, v),
                        ...strategists.slice(0, s),
                        ...duelists.slice(0, d)
                    ];

                    let baseScore = teamCandidates.reduce((sum, curr) => sum + curr[1], 0);
                    let teamNames = teamCandidates.map(c => c[0]);
                    
                    let synergyScore = 0;
                    for (let teamup of this.teamupsData) {
                        let heroesInTeamup = teamup.heroes ||[];
                        let isSubset = heroesInTeamup.every(h => teamNames.includes(h));
                        if (heroesInTeamup.length > 1 && isSubset) {
                            synergyScore += this.SYNERGY_BONUS;
                        }
                    }

                    let totalScore = baseScore + synergyScore;
                    if (totalScore > bestScore) {
                        bestScore = totalScore;
                        bestTeam = teamNames;
                    }
                }
            }
        }

        if (bestTeam.length === 0) {
            bestTeam = sortedHeroes.slice(0, 6).map(h => h[0]);
        }
        return bestTeam;
    }

    getRecommendedHeroes(sortedScoresObj, allyTeam = [], bannedTeam = []) {
        let sortedHeroes = Object.entries(sortedScoresObj).sort((a, b) => b[1] - a[1]);
        
        let currentRoles = { Vanguard: 0, Duelist: 0, Strategist: 0 };
        for (let hero of allyTeam) {
            for (let r in this.heroRoles) {
                if (this.heroRoles[r].includes(hero)) {
                    currentRoles[r]++;
                    break;
                }
            }
        }

        let v = currentRoles.Vanguard;
        let d = currentRoles.Duelist;
        let s = currentRoles.Strategist;
        
        let neededRoles = [];
        
        if (s < 2) neededRoles.push("Strategist");
        if (v < 2) neededRoles.push("Vanguard");
        if (d < 2) neededRoles.push("Duelist");
        
        if (v >= 2 && d >= 2 && s >= 2) {
            return [];
        }
        
        let recommended = [];
        
        if (allyTeam.length === 0) {
            for (let role of ["Vanguard", "Duelist", "Strategist"]) {
                let candidates = sortedHeroes.filter(h => 
                    this.heroRoles[role] && 
                    this.heroRoles[role].includes(h[0]) &&
                    !bannedTeam.includes(h[0])
                );
                recommended.push(...candidates.map(h => h[0]));
            }
            return [...new Set(recommended)];
        }
        
        for (let role of neededRoles) {
            let candidates = sortedHeroes.filter(h => 
                this.heroRoles[role] && 
                this.heroRoles[role].includes(h[0]) && 
                !allyTeam.includes(h[0]) &&
                !bannedTeam.includes(h[0])
            );
            recommended.push(...candidates.map(h => h[0]));
        }
        
        return [...new Set(recommended)];
    }

    calculateCounterScoresForTeam(enemyTeam, mapName = null) {
        if (!enemyTeam || enemyTeam.length === 0) return { scores: {}, optimalTeam:[] };

        let rawScoresTuples = this.calculateTeamCounters(enemyTeam, true);
        let finalScores = this.absoluteWithContext(rawScoresTuples);

        if (mapName) {
            for (let hero in finalScores) {
                let mapBonus = this.getMapScore(hero, mapName);
                if (mapBonus > 0) finalScores[hero] += mapBonus;
            }
        }

        let optimalTeam = this.selectOptimalTeam(finalScores);
        return { scores: finalScores, optimalTeam: optimalTeam };
    }

    applyFavoriteTeamupBonus(scores, allyHeroes = [], favoriteTeamupNames = [], myHero = null) {
        if (!favoriteTeamupNames || favoriteTeamupNames.length === 0) return scores;
        if (!this.teamupsData || this.teamupsData.length === 0) return scores;

        let bonus = parseFloat(localStorage.getItem('favTeamupBonus'));
        if (isNaN(bonus)) bonus = this.FAVORITE_TEAMUP_BONUS;
        let allySet = new Set((allyHeroes || []).map(h => h.toLowerCase()));
        // Мой герой — НЕ тиммейт: если я переключусь на получателя бонуса,
        // "союзник"-якорь исчезнет вместе со мной, тимап не активен.
        if (myHero) allySet.delete(this.normalizeHeroName(myHero).toLowerCase());

        for (let tu of this.teamupsData) {
            if (!favoriteTeamupNames.includes(tu.name)) continue;
            let heroes = tu.heroes || [];
            if (heroes.length < 2) continue;

            let receiver = this.normalizeHeroName(heroes[0]);
            let ally = this.normalizeHeroName(heroes[1]);

            // Тимап активен только если нужный союзник уже в нашей команде
            if (!allySet.has(ally.toLowerCase())) continue;

            if (scores[receiver] === undefined) continue;
            scores[receiver] += bonus;
        }

        return scores;
    }

    getFavoriteTeamupBoosts(allyHeroes = [], favoriteTeamupNames = [], myHero = null) {
        let boosts = {};
        if (!favoriteTeamupNames || favoriteTeamupNames.length === 0) return boosts;
        if (!this.teamupsData || this.teamupsData.length === 0) return boosts;

        let allySet = new Set((allyHeroes || []).map(h => h.toLowerCase()));
        // Мой герой — НЕ тиммейт (см. applyFavoriteTeamupBonus).
        if (myHero) allySet.delete(this.normalizeHeroName(myHero).toLowerCase());

        for (let tu of this.teamupsData) {
            if (!favoriteTeamupNames.includes(tu.name)) continue;
            let heroes = tu.heroes || [];
            if (heroes.length < 2) continue;

            let receiver = this.normalizeHeroName(heroes[0]);
            let ally = this.normalizeHeroName(heroes[1]);

            // Тимап активен только если нужный союзник уже в нашей команде
            if (!allySet.has(ally.toLowerCase())) continue;

            boosts[receiver] = ally;
        }

        return boosts;
    }

    calculateTierListScores() {
        let rawScoresTuples = this.calculateTeamCounters(this.allHeroes, true);
        return this.absoluteWithContext(rawScoresTuples);
    }

    calculateTierListScoresWithMap(mapName = null) {
        let scores = this.calculateTierListScores();
        if (mapName) {
            for (let hero in scores) {
                let mapBonus = this.getMapScore(hero, mapName);
                if (mapBonus > 0) scores[hero] += mapBonus;
            }
        }
        return scores;
    }
}