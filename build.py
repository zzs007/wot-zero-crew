# -*- coding: utf-8 -*-
"""构建零历练乘员增强插件（.wotmod）—— P0 去重版

与 1.25.0 基线的唯一差别是运行时脚本的合并方式，界面效果不变：

  1.25.0：12 份运行时脚本（10 份完全相同的 zero_crew_crew_detail.js
          + zero_crew_barracks.js + zero_crew_probe.js），每份各自注入自己所在的 html。
  本版本：合并成一份 js/zero_crew_runtime.js，放在
          res/gui/gameface/_dist/production/lobby/crew/zero_crew_runtime.js，
          12 个 html 都按自身目录深度引这同一份文件。

客户端 bundle / css 里已有的补丁（11 个 bundle、3 个 css、python 侧 pyc）与基线完全一致，
直接从 baseline/*.wotmod 原样取用，因此本脚本不重写任何客户端代码。
python 侧的 pyc 也沿用基线里的那份（其源码当时未纳入本仓库，src/ 下的 .py 是更早的草稿）。

用法（在 g:\\crew\\wot-zero-crew 下）：
    python build.py                 # 只打包到 dist/
    python build.py --install       # 打包并装到 mods/<版本>/
    python build.py --install --loose   # 同时写松散文件，改完重开视图即生效
"""

import argparse
import os
import re
import shutil
import sys
import tempfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
BASELINE = os.path.join(HERE, 'baseline', 'me.local.zero_crew_marker_1.25.0_2.4.2.2.wotmod')
RUNTIME_JS = os.path.join(HERE, 'js', 'zero_crew_runtime.js')
META = os.path.join(HERE, 'meta.xml')
DIST = os.path.join(HERE, 'dist')

DEFAULT_CLIENT = r'E:\Games\World_of_Tanks_CN'

# 运行时脚本在包内的落点：10 个乘员视图共用，深度各不相同，所以按相对路径引用
RUNTIME_REL = 'res/gui/gameface/_dist/production/lobby/crew/zero_crew_runtime.js'
PRODUCTION = 'res/gui/gameface/_dist/production/'

# 需要重新注入 <script> 的页面（客户端原版 html + 一行 script）
HTML_INJECT = [
    PRODUCTION + 'lobby/crew/BarracksView/BarracksView.html',
    PRODUCTION + 'lobby/crew/MemberChangeView/MemberChangeView.html',
    PRODUCTION + 'lobby/crew/MentorAssigmentView/MentorAssigmentView.html',
    PRODUCTION + 'lobby/crew/QuickTrainingView/QuickTrainingView.html',
    PRODUCTION + 'lobby/crew/SkillsTrainingView/SkillsTrainingView.html',
    PRODUCTION + 'lobby/crew/TankChangeView/TankChangeView.html',
    PRODUCTION + 'lobby/crew/TankmanContainerView/TankmanContainerView.html',
    PRODUCTION + 'lobby/crew/dialogs/MentorAssignmentDialog/MentorAssignmentDialog.html',
    PRODUCTION + 'lobby/crew/dialogs/PerksResetDialog/PerksResetDialog.html',
    PRODUCTION + 'lobby/crew/personal_case/PersonalFileView/PersonalFileView.html',
    PRODUCTION + 'lobby/crew/tooltips/TankmanTooltip/TankmanTooltip.html',
    PRODUCTION + 'lobby/crew/widgets/CrewWidget/CrewWidget.html',
    PRODUCTION + 'mono/hangar/tooltips/tooltips.html',
]

# 基线里这些文件是“每页一份”的旧运行时，合并后不再随包发布
DROP_BASELINE_NAMES = (
    'zero_crew_crew_detail.js',
    'zero_crew_barracks.js',
    'zero_crew_probe.js',
)

# 对基线 bundle 的定点替换：给档案页的每个技能格补一个稳定类名，
# 这样 CSS 才能统一强化「主要专业 / 额外专业」两组卡片（原类名带哈希，不可预知）
JS_PATCH = {
    'res/gui/gameface/_dist/production/lobby/crew/TankmanContainerView/'
    'TankmanContainerView.js': [
        ('m&&(h?"zeroCrewDetailSkill zeroCrewDetailSkillBonus":"zeroCrewDetailSkill")',
         'm&&(h?"zeroCrewDetailSkill zeroCrewDetailSkillBonus":"zeroCrewDetailSkill"),'
         '"zcPerkTile",h?"zcPerkTileBonus":"zcPerkTileMain"'),
    ],
    # 「主要专业 / 额外专业」整页（SkillsTrainingWindow）：左侧乘员卡片不渲染名字，
    # 运行时脚本按文本判定无效，只能在渲染时直接读 fullName 里的不可见标记
    'res/gui/gameface/_dist/production/lobby/crew/SkillsTrainingView/'
    'SkillsTrainingView.js': [
        ('p()(ut.base,n&&ut.base__disabled,ut[`base__${s}`])',
         'p()(ut.base,n&&ut.base__disabled,ut[`base__${s}`],'
         '(window.__zcDetailCard&&window.__zcDetailCard(t))||"")'),
        # 左侧卡片里的 24x24 小技能图标：让组件把技能的 isZero 透出来并挂金框类
        ('E=({size:e,isIrrelevant:t,efficiencyState:n,type:a,iconName:o,name:E,'
         'skillState:f,battleBooster:p,className:v})=>',
         'E=({size:e,isIrrelevant:t,efficiencyState:n,type:a,iconName:o,name:E,'
         'skillState:f,battleBooster:p,className:v,isZero:zcIsZero})=>'),
        ('className:g.Z.background',
         'className:r()(g.Z.background,zcIsZero&&"zeroCrewDetailSkillMiniBg")'),
    ],
}

# 对基线 css 的定点替换（只删掉呼吸动画那一行，金框配色/阴影全部保留，
# 车库乘员栏金框、车库弹出卡技能格金框要“醒目不闪”）
CSS_PATCH = {
    'res/gui/gameface/_dist/production/mono/hangar/main/main.css': [
        ('  animation: zeroCrewGlowPulse 2s ease-in-out infinite;\n', ''),
    ],
    'res/gui/gameface/_dist/production/mono/hangar/tooltips/tooltips.css': [
        ('  animation: zeroCrewPerkPulse 1.8s ease-in-out infinite;\n', ''),
    ],
}


def readClientFile(client, relPath):
    """从客户端的 gui-part*.pkg 里取原版资源（客户端包内路径不带 res/ 前缀）。"""
    import glob
    name = relPath[4:] if relPath.startswith('res/') else relPath
    for pkg in sorted(glob.glob(os.path.join(client, 'res', 'packages', 'gui-part*.pkg'))):
        with zipfile.ZipFile(pkg) as z:
            for info in z.infolist():
                if info.filename == name:
                    return z.read(info)
    raise RuntimeError('客户端资源里找不到 %s' % relPath)


def detectGameVersion(client):
    pathsXml = os.path.join(client, 'paths.xml')
    if os.path.isfile(pathsXml):
        with open(pathsXml, 'r', encoding='utf-8', errors='ignore') as f:
            found = re.findall(r'res_mods[/\\](\d+\.\d+\.\d+\.\d+)', f.read())
        if found:
            return found[0]
    modsDir = os.path.join(client, 'mods')
    versions = [n for n in os.listdir(modsDir)
                if re.match(r'^\d+\.\d+\.\d+\.\d+$', n)] if os.path.isdir(modsDir) else []
    if versions:
        return sorted(versions)[-1]
    raise RuntimeError('无法从 paths.xml 或 mods 目录判断客户端版本：%s' % client)


def htmlScriptTag(htmlRel, runtimeRel):
    """按 html 所在深度换算到 production 根，再拼出运行时脚本的相对路径。"""
    inner = htmlRel[len(PRODUCTION):]
    depth = len(inner.split('/')) - 1
    nameInProduction = runtimeRel[len(PRODUCTION):]
    return u'<script src="%s%s"></script>\n' % ('../' * depth, nameInProduction)


def injectHtml(data, tag, label):
    text = data.decode('utf-8')
    if 'zero_crew' in text:
        raise RuntimeError('%s 里已经带 zero_crew 注入，客户端可能被改过' % label)
    if text.count(u'</body>') != 1:
        raise RuntimeError('%s 结构变化：找不到唯一的 </body>' % label)
    return text.replace(u'</body>', tag + u'</body>').encode('utf-8')


def readMeta():
    with open(META, 'r', encoding='utf-8') as f:
        text = f.read()
    modId = re.search(r'<id>(.*?)</id>', text).group(1).strip()
    version = re.search(r'<version>(.*?)</version>', text).group(1).strip()
    return text, modId, version


def isDropped(member):
    return os.path.basename(member) in DROP_BASELINE_NAMES


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--client', default=DEFAULT_CLIENT)
    parser.add_argument('--install', action='store_true')
    parser.add_argument('--loose', action='store_true',
                        help='同时把包内文件以松散文件写入 res_mods，改完重开视图即可生效')
    args = parser.parse_args()

    if not os.path.isfile(BASELINE):
        raise RuntimeError('缺少基线包：%s' % BASELINE)

    gameVersion = detectGameVersion(args.client)
    metaText, modId, modVersion = readMeta()
    with open(RUNTIME_JS, 'rb') as f:
        runtimeBytes = f.read()

    staging = tempfile.mkdtemp(prefix='wotmod_build_')
    try:
        carried = []
        regenerated = []
        dropped = []
        expected = {}

        with zipfile.ZipFile(BASELINE) as base:
            baseline = {info.filename: base.read(info) for info in base.infolist()}

            for member, data in sorted(baseline.items()):
                if member == 'meta.xml':
                    continue
                if isDropped(member):
                    dropped.append(member)
                    continue
                if member in HTML_INJECT:
                    continue
                for patches, label in ((CSS_PATCH, 'css'), (JS_PATCH, 'bundle')):
                    if member not in patches:
                        continue
                    text = data.decode('utf-8')
                    for old, new in patches[member]:
                        hits = text.count(old)
                        if hits != 1:
                            raise RuntimeError('%s %s 里 %r 命中 %d 次（应为 1 次），基线可能已变'
                                               % (label, member, old.strip(), hits))
                        text = text.replace(old, new)
                    data = text.encode('utf-8')
                expected[member] = data
                dst = os.path.join(staging, member.replace('/', os.sep))
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                with open(dst, 'wb') as f:
                    f.write(data)
                carried.append(member)

        # JS_PATCH 里有些页面基线包里本来就没有（1.25.0 没覆盖过），
        # 这种直接从客户端读原版再打补丁
        missing = [m for m in JS_PATCH if m not in carried and m not in regenerated]
        for rel in missing:
            text = readClientFile(args.client, rel).decode('utf-8')
            for old, new in JS_PATCH[rel]:
                hits = text.count(old)
                if hits != 1:
                    raise RuntimeError('bundle %s 里 %r 命中 %d 次（应为 1 次），基线可能已变'
                                       % (rel, old.strip(), hits))
                text = text.replace(old, new)
            dst = os.path.join(staging, rel.replace('/', os.sep))
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            with open(dst, 'wb') as f:
                f.write(text.encode('utf-8'))
            regenerated.append(rel)

        # 合并后的运行时脚本
        dst = os.path.join(staging, RUNTIME_REL.replace('/', os.sep))
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with open(dst, 'wb') as f:
            f.write(runtimeBytes)

        # 12 个页面重新注入（客户端原版 + 一行 script）
        for htmlRel in HTML_INJECT:
            dst = os.path.join(staging, htmlRel.replace('/', os.sep))
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            tag = htmlScriptTag(htmlRel, RUNTIME_REL)
            with open(dst, 'wb') as f:
                f.write(injectHtml(readClientFile(args.client, htmlRel), tag, htmlRel))
            regenerated.append(htmlRel)

        files = sorted(carried + regenerated + [RUNTIME_REL])

        os.makedirs(DIST, exist_ok=True)
        outName = '%s_%s_%s.wotmod' % (modId, modVersion, gameVersion)
        outPath = os.path.join(DIST, outName)
        # 客户端只接受未压缩(stored)的 .wotmod，压缩会报 "compression not supported"
        with zipfile.ZipFile(outPath, 'w', zipfile.ZIP_STORED) as z:
            z.writestr('meta.xml', metaText.encode('utf-8'))
            for rel in files:
                z.write(os.path.join(staging, rel.replace('/', os.sep)), rel)

        # 自检：沿用基线的文件必须与“基线（+ 追加块）”字节一致
        mismatched = []
        with zipfile.ZipFile(outPath) as z:
            produced = {n: z.read(n) for n in z.namelist()}
        for member in carried:
            if produced.get(member) != expected[member]:
                mismatched.append(member)
        if mismatched:
            raise RuntimeError('自检失败，这些文件与基线不一致：%s' % ', '.join(mismatched))

        size = os.path.getsize(outPath)
        print('built : %s (%.1f KB, %d files)' % (outPath, size / 1024.0, len(files) + 1))
        print('game  : %s (%s)' % (gameVersion, args.client))
        print('carry : %d 个客户端文件沿用基线（11 bundle + 3 css + 1 pyc）' % len(carried))
        print('css   : %d 个文件做了定点替换（去掉呼吸动画）' % len(CSS_PATCH))
        print('inject: %d 个 html 重新注入 %s' % (len(regenerated), RUNTIME_REL))
        print('drop  : %d 份旧运行时（合并为 1 份）' % len(dropped))
        for member in dropped:
            print('        - %s' % os.path.basename(member))

        if args.install:
            targetDir = os.path.join(args.client, 'mods', gameVersion)
            os.makedirs(targetDir, exist_ok=True)
            target = os.path.join(targetDir, outName)
            try:
                shutil.copyfile(outPath, target)
                print('install: %s' % target)
            except OSError:
                print('locked : %s（游戏占用了包，退出游戏后再装；本次仍写松散文件）' % target)
            for name in os.listdir(targetDir):
                if 'zero_crew_marker' in name and name.endswith('.wotmod') and name != outName:
                    try:
                        os.remove(os.path.join(targetDir, name))
                        print('removed: %s' % name)
                    except OSError:
                        print('locked : %s（游戏占用了旧包，退出游戏后再删）' % name)

        if args.loose:
            # 松散文件：res_mods/<版本>/ 直接对应游戏 res/ 的内容根，去掉包内 "res/" 前缀
            looseRoot = os.path.join(args.client, 'res_mods', gameVersion)
            for rel in files:
                looseRel = rel[4:] if rel.startswith('res/') else rel
                dst = os.path.join(looseRoot, looseRel.replace('/', os.sep))
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                shutil.copyfile(os.path.join(staging, rel.replace('/', os.sep)), dst)
            print('loose : %s (%d files)' % (looseRoot, len(files)))
    finally:
        shutil.rmtree(staging, ignore_errors=True)


if __name__ == '__main__':
    sys.exit(main())
