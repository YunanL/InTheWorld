from pathlib import Path
import json
import re
import zipfile

HOSTILES = ['zombie','zombie_villager','husk','drowned','skeleton','stray','bogged','wither_skeleton','creeper','spider','cave_spider','enderman','endermite','silverfish','slime','magma_cube','witch','pillager','vindicator','evoker','vex','ravager','phantom','blaze','breeze','ghast','hoglin','zoglin','piglin','piglin_brute','zombified_piglin','guardian','elder_guardian','shulker','warden','creaking','wither','ender_dragon']

def install(root):
    root = Path(root)
    properties = root / 'server.properties'
    text = properties.read_text()
    values = dict(line.split('=',1) for line in text.splitlines() if '=' in line and not line.startswith('#'))
    name = values.get('level-name','world')
    if Path(name).name != name or name in ('.','..'):
        raise RuntimeError('世界目录名无效，未安装环境规则。')
    pack_format = None
    with zipfile.ZipFile(root / 'cache/mojang_1.21.6.jar') as archive:
        pack_format = json.loads(archive.read('version.json'))['pack_version']['data']
    pack = root / name / 'datapacks/intheworld_hunger'
    def write(relative, content):
        path = pack / relative
        path.parent.mkdir(parents=True,exist_ok=True)
        path.write_text(content)
    write('pack.mcmeta',json.dumps({'pack':{'pack_format':pack_format,'description':'InTheWorld: hunger and animals, no hostile monsters'}},indent=2))
    write('data/minecraft/tags/function/tick.json',json.dumps({'values':['intheworld:remove_hostiles']}))
    write('data/intheworld/tags/entity_type/hostile.json',json.dumps({'values':[{'id':'minecraft:'+name,'required':False} for name in HOSTILES]}))
    # Remove hostile entities only; neither players nor passive animals are selected.
    # Disposal below the build limit avoids accessible drops altering the experiment economy.
    commands=[]
    for dimension in ['overworld','the_nether','the_end']:
        commands.extend(['execute in minecraft:'+dimension+' as @e[type=#intheworld:hostile] at @s run tp @s ~ -512 ~', 'execute in minecraft:'+dimension+' as @e[type=#intheworld:hostile] run kill @s'])
    write('data/intheworld/function/remove_hostiles.mcfunction','\n'.join(commands)+'\n')
    for key,value in {'difficulty':'normal','gamemode':'survival','force-gamemode':'true','spawn-monsters':'false','spawn-animals':'true'}.items():
        pattern = r'^'+re.escape(key)+r'=.*$'
        if re.search(pattern,text,re.M):text=re.sub(pattern,key+'='+value,text,flags=re.M)
        else:text+='\n'+key+'='+value+'\n'
    properties.write_text(text)
    return pack
