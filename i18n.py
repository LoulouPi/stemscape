# SPDX-License-Identifier: GPL-3.0-or-later
"""界面的语言，Python 这头：跟 web/i18n.js 读同一张英文表 web/lang/en.json，中文原文当键，t("文件不在：{path}", path=p)。
中文时原样回（带数的照样填进去），所以中文界面跟没加英文以前一字不差。

用哪种语言：
- 另开的子进程（选文件框、出视频）从环境变量 STEMSCAPE_LANG 接（child_env() 给开它的那头用）；
- 服务开起来时照设置.json 的 lang（server.py 调 use()），没有就看 Windows：区域或语言列表第一位是中文的用中文，
  都不是看显示语言；页面还没来之前的话（启动时的报错）用它；
- 页面来了以后每个请求带着 cookie lang（web/i18n.js 写的：设置里的 lang；没设过、区域或语言列表第一位是中文的，
  服务填 zh 进页面；都不是的照 navigator.language），server.py 收到就 use()，
  后台线程里发的话（分析、出视频的进度）用最近一次的。
只翻给人看的字：存进项目的东西只有新建的那一下跟着语言（新歌的名字、第一段的名字、放分轨的夹），已有的项目不动。"""
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
_EN = None


def system_langs():
    """Windows 上用户的区域、语言列表的第一位（设置 → 时间和语言 → 语言里排在最上面的）。
    显示语言是英文、区域和语言列表是中文的人不少，所以没设过语言时先看这两样，不只看显示语言。"""
    out = []
    try:
        import ctypes
        from ctypes import wintypes
        k = ctypes.windll.kernel32
        buf = ctypes.create_unicode_buffer(85)
        if k.GetUserDefaultLocaleName(buf, 85):
            out.append(buf.value)
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Control Panel\International\User Profile") as key:
                v = winreg.QueryValueEx(key, "Languages")[0]
            out.append(v[0])
        except (OSError, IndexError, TypeError):     # 没有这一项的老 Windows：问系统要
            num, size = wintypes.ULONG(), wintypes.ULONG(0)
            if k.GetUserPreferredUILanguages(0x8, ctypes.byref(num), None, ctypes.byref(size)) and size.value:
                b = ctypes.create_unicode_buffer(size.value)
                if k.GetUserPreferredUILanguages(0x8, ctypes.byref(num), b, ctypes.byref(size)):
                    out.append(b.value)
    except Exception:
        pass
    return [x for x in out if isinstance(x, str) and x]


def system_zh():
    """区域或语言列表第一位是中文：没设过语言时页面用中文（server.py 填进 window.语言）"""
    return any(x.lower().startswith("zh") for x in system_langs())


def _system():
    """没设过语言、页面还没来时（启动时的话）用哪种：区域或语言列表第一位是中文就中文，都不是看显示语言"""
    if system_zh():
        return "zh"
    try:
        import ctypes
        return "zh" if ctypes.windll.kernel32.GetUserDefaultUILanguage() & 0x3FF == 0x04 else "en"
    except Exception:
        import locale
        return "zh" if (locale.getlocale()[0] or "").lower().startswith(("zh", "chinese")) else "en"


_lang = os.environ.get("STEMSCAPE_LANG") if os.environ.get("STEMSCAPE_LANG") in ("zh", "en") else _system()


def use(lang):
    global _lang
    if lang in ("zh", "en"):
        _lang = lang


def lang():
    return _lang


def child_env(env=None):
    return dict(env if env is not None else os.environ, STEMSCAPE_LANG=_lang)


NOTE = re.compile(r"〔[^〔〕]*〕$")     # 同一句中文在两处要两种英文：键末尾加〔说明〕分开，中文时去掉（跟 web/i18n.js 一样）


def en(s):
    """这句的英文（不管现在是哪种语言）；表里没有就原样（去掉末尾的〔说明〕）"""
    global _EN
    if _EN is None:
        try:
            with open(os.path.join(HERE, "web", "lang", "en.json"), encoding="utf-8") as f:
                _EN = json.load(f)
        except (OSError, ValueError):
            _EN = {}
    return _EN[s] if s in _EN else NOTE.sub("", s)


def t(text, /, **kw):
    """text 只能按位置给：占位叫什么都行（{s}、{text} 也行）"""
    text = en(text) if _lang == "en" else NOTE.sub("", text)
    if kw:
        text = re.sub(r"\{(\w+)\}", lambda m: str(kw[m.group(1)]) if m.group(1) in kw else m.group(0), text)
    return text
