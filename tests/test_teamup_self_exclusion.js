// Юнит-тест исключения МОЕГО героя из тимап-логики (logic.js).
// Проблема: если я сижу на Груте, трей бустил Rocket по тимапу "PLANET X PALS"
// (Rocket+Groot), хотя после моего переключения Грута в команде не будет.
// Запуск: node tests/test_teamup_self_exclusion.js  (0 = всё зелёное)

'use strict';

const fs = require('fs');
const path = require('path');

// logic.js дергает localStorage только в applyFavoriteTeamupBonus
global.localStorage = {
    getItem: () => null,
    setItem: () => {}
};

const src = fs.readFileSync(path.join(__dirname, '..', 'overwolf_app', 'logic.js'), 'utf8');
const CounterpickLogic = new Function(src + '\n;return CounterpickLogic;')();

function makeLogic() {
    let logic = new CounterpickLogic();
    logic.allHeroes = ['Rocket Raccoon', 'Groot', 'Jeff The Land Shark', 'Mantis'];
    logic.teamupsData = [
        // получатель бонуса heroes[0], союзник-якорь heroes[1]
        { name: 'PLANET X PALS', tier: 'A', heroes: ['rocket-raccoon', 'groot'] },
        { name: 'BUBBLE BUDDIES', tier: 'B', heroes: ['groot', 'jeff-the-land-shark'] },
        { name: 'WILD WALL', tier: 'S', heroes: ['groot', 'mantis'] }
    ];
    return logic;
}

let failures = 0;
function check(name, cond, detail) {
    if (cond) {
        console.log('PASS:', name);
    } else {
        failures++;
        console.error('FAIL:', name, detail !== undefined ? '→ ' + JSON.stringify(detail) : '');
    }
}

const FAV = ['PLANET X PALS', 'BUBBLE BUDDIES', 'WILD WALL'];
const BASE_SCORES = {
    'Rocket Raccoon': 50,
    'Groot': 60,
    'Jeff The Land Shark': 40,
    'Mantis': 30
};

// --- applyFavoriteTeamupBonus ---

// 1. Я на Груте, Грут попал в ally_heroes (как сейчас делает background) —
//    бонус Ракету за тимап с Грутом НЕ даётся.
{
    let logic = makeLogic();
    let scores = logic.applyFavoriteTeamupBonus(
        Object.assign({}, BASE_SCORES), ['Groot'], FAV, 'Groot'
    );
    check('я на Груте → Rocket без бонуса', scores['Rocket Raccoon'] === 50, scores);
}

// 2. Грут — тиммейт, а я на другом герое → бонус даётся (старое поведение живо).
{
    let logic = makeLogic();
    let scores = logic.applyFavoriteTeamupBonus(
        Object.assign({}, BASE_SCORES), ['Groot', 'Mantis'], FAV, 'Mantis'
    );
    check(
        'Грут-тиммейт → Rocket +25',
        scores['Rocket Raccoon'] === 50 + logic.FAVORITE_TEAMUP_BONUS,
        scores
    );
}

// 3. myHero = null → старое поведение (обратная совместимость).
{
    let logic = makeLogic();
    let scores = logic.applyFavoriteTeamupBonus(Object.assign({}, BASE_SCORES), ['Groot'], FAV);
    check(
        'myHero=null, Грут в союзниках → Rocket +25',
        scores['Rocket Raccoon'] === 50 + logic.FAVORITE_TEAMUP_BONUS,
        scores
    );
}

// 4. Регистронезависимость и варианты написания моего героя.
{
    let logic = makeLogic();
    let scores = logic.applyFavoriteTeamupBonus(
        Object.assign({}, BASE_SCORES), ['Groot'], FAV, 'groot'
    );
    check('myHero="groot" (lower) → Rocket без бонуса', scores['Rocket Raccoon'] === 50, scores);
}

// 5. Мой герой не является якорем активного тимапа — ничего не изменилось.
//    (Jeff — якорь BUBBLE BUDDIES, но в ally_heroes его нет.)
{
    let logic = makeLogic();
    let scores = logic.applyFavoriteTeamupBonus(
        Object.assign({}, BASE_SCORES), ['Groot'], FAV, 'Jeff The Land Shark'
    );
    check(
        'myHero-якорь отсутствует в союзниках → Rocket +25 как раньше',
        scores['Rocket Raccoon'] === 50 + logic.FAVORITE_TEAMUP_BONUS,
        scores
    );
}

// 6. Я на Jeff (якорь BUBBLE BUDDIES) и Jeff есть в ally_heroes —
//    Грут-получатель НЕ получает бонус за тимап со мной.
{
    let logic = makeLogic();
    let scores = logic.applyFavoriteTeamupBonus(
        Object.assign({}, BASE_SCORES), ['Jeff The Land Shark', 'Groot'], FAV, 'Jeff The Land Shark'
    );
    check(
        'я на Jeff → Groot без бонуса (тимап со мной не активен)',
        scores['Groot'] === 60,
        scores
    );
    check(
        'я на Jeff → Rocket +25 (Грут-тиммейт по-прежнему в команде)',
        scores['Rocket Raccoon'] === 50 + logic.FAVORITE_TEAMUP_BONUS,
        scores
    );
}

// --- getFavoriteTeamupBoosts ---

// 7. Я на Груте → ни у кого нет тимап-иконки "с Грутом".
{
    let logic = makeLogic();
    let boosts = logic.getFavoriteTeamupBoosts(['Groot'], FAV, 'Groot');
    check('я на Груте → boosts пуст', Object.keys(boosts).length === 0, boosts);
}

// 8. Грут-тиммейт → Rocket имеет тимап-иконку "с Грутом".
{
    let logic = makeLogic();
    let boosts = logic.getFavoriteTeamupBoosts(['Groot'], FAV, null);
    check('Грут-тиммейт → boosts[Rocket]="Groot"', boosts['Rocket Raccoon'] === 'Groot', boosts);
}

if (failures > 0) {
    console.error(`\n${failures} проверок упало`);
    process.exit(1);
}
console.log('\nВсе проверки зелёные');
