# -*- coding: utf-8 -*-
"""Обёртка: юнит-тест тимап-логики (logic.js) на Node.

Проверяет, что мой собственный герой (is_local) не считается тиммейтом
при активации избранных тимапов: если я переключусь, "союзника" в команде
не будет. Сам тест: tests/test_teamup_self_exclusion.js
"""
import os
import subprocess

import pytest

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JS_TEST = os.path.join(PROJECT_ROOT, "tests", "test_teamup_self_exclusion.js")


def test_teamup_self_exclusion():
    if not os.path.exists(JS_TEST):
        pytest.skip("JS-тест не найден")
    result = subprocess.run(
        ["node", JS_TEST],
        capture_output=True,
        text=True,
        cwd=PROJECT_ROOT,
        timeout=60,
    )
    assert result.returncode == 0, "JS-тест упал:\n" + result.stdout + result.stderr
