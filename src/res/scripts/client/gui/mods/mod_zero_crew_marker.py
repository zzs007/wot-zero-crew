# -*- coding: utf-8 -*-
"""零历练乘员增强显示插件（WoT 2.4.2.x）

判定依据：乘员数据里的免费技能数量（Tankman.freeSkillsCount > 0），
带免费技能的乘员即“零历练”乘员（技能不消耗历练经验）。

实现方式：本文件只做一件事 —— 给零历练乘员的名字字段末尾追加不可见字符
（U+200B，界面看不出变化）。界面侧由注入的运行时脚本 js/zero_crew_ui.js
扫 DOM 文本认出这些乘员并打金色标记，因此不需要复制或补丁任何客户端 bundle。

需要覆盖的名字来源（不同界面的视图模型取法不同）：
1. Tankman.getFullUserNameWithSkin()      —— 悬停卡 / 车库弹出卡
2. Tankman.fullUserName                   —— 兵营/乘员栏卡片模型
3. first/last 名字字段                     —— 部分卡片只取单个字段
4. setRecruitTankmanModel 造出来的新兵卡片 —— 名字绕开了 Tankman
5. CrewPresenter._createTankmanModel      —— 车库乘员栏卡片（默认不带名字）

函数入口：init() 由客户端的 gui.mods 加载器在进入车库前调用。
"""

import traceback

LOG_PREFIX = '[zeroCrewMarker]'
PATCH_FLAG = '_zeroCrewMarkerPatched'

# 不可见标记：只加在界面模型上，不改变显示出来的名字
INVISIBLE_MARK = u'\u200b'
# 车库乘员栏的哨兵值：界面侧 bundle 补丁据此认出零历练乘员，
# 真实值是 -(MAGIC + 零历练技能数)，bundle 里反算数量用来点亮对应个数的技能格
ZERO_SENTINEL_MAGIC = 12345


def _zeroSkillCount(tman):
    """零历练技能数量（可能有双零历练等多技能乘员）。"""
    if tman is None:
        return 0
    try:
        return max(0, int(tman.freeSkillsCount))
    except Exception:
        return 0


def _markName(name, count):
    """给名字末尾追加 count 个不可见标记（已带标记则不重复追加）。"""
    if count <= 0 or not name:
        return name
    try:
        if INVISIBLE_MARK in name:
            return name
    except Exception:
        return name
    return u'%s%s' % (name, INVISIBLE_MARK * count)


def _patchFullUserName():
    """悬停卡/提示卡用的是 getFullUserNameWithSkin()。"""
    from gui.shared.gui_items.Tankman import Tankman
    cls = Tankman
    if getattr(cls, PATCH_FLAG, False):
        return
    orig = cls.getFullUserNameWithSkin

    def getFullUserNameWithSkin(self):
        return _markName(orig(self), _zeroSkillCount(self))

    cls.getFullUserNameWithSkin = getFullUserNameWithSkin
    setattr(cls, PATCH_FLAG, True)
    print '%s full user name patched (invisible mark)' % LOG_PREFIX


def _patchFullUserNameAttr():
    """兵营卡片等界面直接读 Tankman.fullUserName。"""
    from gui.shared.gui_items.Tankman import Tankman
    cls = Tankman
    flag = PATCH_FLAG + 'Attr'
    if getattr(cls, flag, False):
        return
    prop = getattr(cls, 'fullUserName', None)
    if not isinstance(prop, property):
        print '%s fullUserName is not a property, skipped' % LOG_PREFIX
        return
    fget = prop.fget

    def getter(self):
        return _markName(fget(self), _zeroSkillCount(self))

    cls.fullUserName = property(getter, prop.fset, prop.fdel)
    setattr(cls, flag, True)


def _patchNameAttr():
    """视图模型常用 firstLastName / lastUserName 拼名字。
    标记只加在“姓”上（lastUserName/lastName/firstLastName），这样“名+姓”拼起来时
    标记数仍然等于零历练技能数，不会因为两个字段各带标记而多点亮技能格。"""
    from gui.shared.gui_items.Tankman import Tankman
    cls = Tankman
    for attr in ('lastUserName', 'lastName', 'firstLastName'):
        flag = '%s_%s' % (PATCH_FLAG, attr)
        if getattr(cls, flag, False):
            continue
        prop = getattr(cls, attr, None)
        if not isinstance(prop, property):
            continue
        fget = prop.fget

        def makeGetter(getter):
            def getterWithMark(self):
                return _markName(getter(self), _zeroSkillCount(self))
            return getterWithMark

        setattr(cls, attr, property(makeGetter(fget), prop.fset, prop.fdel))
        setattr(cls, flag, True)


def _recruitZeroCount(recruitInfo):
    """待招募新兵（普通 Tankman 之外的 recruitInfo）的零历练技能数。"""
    for name in ('getFreeSkillsCount', 'freeSkillsCount'):
        try:
            value = getattr(recruitInfo, name)
            value = value() if callable(value) else value
            return max(0, int(value))
        except Exception:
            pass
    for name in ('getTankman', 'tankman'):
        try:
            tman = getattr(recruitInfo, name)
            tman = tman() if callable(tman) else tman
            if tman is not None:
                return _zeroSkillCount(tman)
        except Exception:
            pass
    # recruitInfo 上的免费技能是一个列表（getFreeSkills），长度就是零历练技能数
    for name in ('getFreeSkills', 'freeSkills'):
        try:
            value = getattr(recruitInfo, name)
            value = value() if callable(value) else value
            if isinstance(value, (list, tuple)):
                return len(value)
        except Exception:
            pass
    return 0


def _patchCardModelSetters():
    """兵营卡片模型：新兵走 setRecruitTankmanModel，名字取自 recruitInfo，绕开了 Tankman 补丁，
    这里在其构建完成后把不可见标记补进模型的 fullUserName（渲染数据里直接带标记）。"""
    from gui.impl.lobby.crew.crew_helpers import model_setters as ms
    flag = PATCH_FLAG + 'CardSetters'
    if getattr(ms, flag, False):
        return
    orig = ms.setRecruitTankmanModel

    def setRecruitTankmanModel(tm, recruitInfo, *args, **kwargs):
        result = orig(tm, recruitInfo, *args, **kwargs)
        try:
            count = _recruitZeroCount(recruitInfo)
            if count > 0:
                tm.setFullUserName(_markName(tm.getFullUserName(), count))
        except Exception:
            print '%s recruit card mark failed: %s' % (LOG_PREFIX, traceback.format_exc())
        return result

    ms.setRecruitTankmanModel = setRecruitTankmanModel
    setattr(ms, flag, True)


def _patchHangarCrewPanel():
    """车库乘员栏（新版 GameFace 车库）：默认卡片模型不带名字，这里补上（带不可见标记）。"""
    from gui.impl.lobby.hangar.presenters.crew_presenter import CrewPresenter
    cls = CrewPresenter
    if getattr(cls, PATCH_FLAG, False):
        return
    orig = cls._createTankmanModel

    def _createTankmanModel(self, *args, **kwargs):
        man = orig(self, *args, **kwargs)
        tman = args[0] if args else kwargs.get('tman')
        try:
            count = _zeroSkillCount(tman)
            if count > 0:
                man.setFullName(_markName(tman.getFullUserNameWithSkin(), count))
                man.setSkillsEfficiencyXP(-(ZERO_SENTINEL_MAGIC + count))
        except Exception:
            print '%s hangar slot mark failed: %s' % (LOG_PREFIX, traceback.format_exc())
        return man

    cls._createTankmanModel = _createTankmanModel
    setattr(cls, PATCH_FLAG, True)


def _patchSkillName():
    """零历练技能的名字字段追加不可见标记：技能格 DOM 里带着这段文本，界面脚本据此逐格精确点亮。"""
    try:
        from gui.shared.gui_items import tankman as tankman_mod
    except Exception:
        return
    for attr in dir(tankman_mod):
        cls = getattr(tankman_mod, attr)
        if not isinstance(cls, type):
            continue
        if not isinstance(getattr(cls, 'isZero', None), property):
            continue
        prop = getattr(cls, 'name', None)
        if not isinstance(prop, property):
            continue
        flag = '%s_Skill_%s' % (PATCH_FLAG, attr)
        if getattr(cls, flag, False):
            continue
        fget = prop.fget

        def makeGetter(getter):
            def getterWithMark(self):
                name = getter(self)
                try:
                    if self.isZero:
                        return _markName(name, 1)
                except Exception:
                    return name
                return name
            return getterWithMark

        setattr(cls, 'name', property(makeGetter(fget), prop.fset, prop.fdel))
        setattr(cls, flag, True)


def init():
    for patch in (_patchFullUserName, _patchFullUserNameAttr, _patchNameAttr,
                  _patchSkillName,
                  _patchCardModelSetters, _patchHangarCrewPanel):
        try:
            patch()
        except Exception:
            print '%s patch failed: %s' % (LOG_PREFIX, patch.__name__)
            print traceback.format_exc()
    print '%s loaded' % LOG_PREFIX


def fini():
    pass
