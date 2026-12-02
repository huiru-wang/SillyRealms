import React, {useState} from 'react';
import {useSRWorld} from '@sillyrealms/sdk';
const columns = ['定位','风貌','特色','险事'] as const;
type Place = {name:string; alias:string[]; region:string; kind:string; lon:number; lat:number} & Record<typeof columns[number],string>;
const places: Place[] = [
  {"name":"苏州","alias":["姑苏","吴门","吴郡"],"region":"江南","kind":"城池","lon":120.618071,"lat":31.302424,"定位":"江南丝市之首，苏绣绸缎名动天下","风貌":"水巷纵横，桥多船多，夜有汽灯夜市，码头喧嚷","特色":"太湖三白、桂花糕；河埠下有水鬼妖精的传闻","险事":"丝市争利暗流汹涌，漕帮与水贼在河网里分赃不均"},
  {"name":"杭州","alias":["临安","钱塘"],"region":"江南","kind":"城池","lon":120.168073,"lat":30.25192,"定位":"湖山胜景之地，茶与绸并盛","风貌":"西湖烟柳，龙井茶山，香客与商旅不绝","特色":"龙井茶、杭绸；湖底有白蛇化形的志怪传闻","险事":"城郊山匪劫道，湖上画舫多是非"},
  {"name":"江宁","alias":["金陵","应天","建康"],"region":"江南","kind":"城池","lon":118.778029,"lat":32.051965,"定位":"江南首府，朝廷在江南的重镇","风貌":"城垣宏伟，官办工厂烟囱冒烟，汽灯照彻长街","特色":"云锦、秦淮灯火；传说江里有镇水神兽","险事":"官场倾轧牵连商号，督署耳目遍布茶楼"},
  {"name":"徽州","alias":["新安","歙州"],"region":"江南","kind":"城池","lon":118.42196,"lat":29.86965,"定位":"徽商故里，宗族如林","风貌":"白墙马头墙，祠堂连着牌坊，书院书声","特色":"徽墨歙砚、盐商巨贾；山中有狐仙讨封的传闻","险事":"宗族械斗一触即发，山道有剪径的强人"},
  {"name":"无锡","alias":["江南小城","主城","居所","水乡小城","小城"],"region":"江南","kind":"城池","lon":120.298039,"lat":31.581942,"定位":"水乡小城，你们的居所","风貌":"白墙黛瓦，石桥连石桥，城郊有座新铺的火车站","特色":"菱角与桂花糕；安稳日子里的烟火气","险事":"此处安稳——风雨都在城外的江湖里"},
  {"name":"武昌","alias":["江夏","鄂州"],"region":"中南","kind":"城池","lon":114.268071,"lat":30.581977,"定位":"两湖首府，九省通衢","风貌":"三镇隔江相望，码头昼夜不歇，江湖气扑面","特色":"热干面与酒肆，洞庭鱼鲜；江上有水匪传说","险事":"码头上帮派林立，一言不合就是刀光"},
  {"name":"长沙","alias":["潭州","星城"],"region":"中南","kind":"城池","lon":112.968047,"lat":28.201916,"定位":"湘水之城，豪侠辈出","风貌":"湘江穿城，岳麓山下书声与刀光并闻","特色":"辣味烟火、岳麓书院；洞庭湖有水贼与河神的传闻","险事":"湖匪劫船，水路上不太平"},
  {"name":"福州","alias":["榕城","三山"],"region":"华南","kind":"城池","lon":119.2981,"lat":26.081942,"定位":"闽地首府，三山环抱","风貌":"榕树蔽街，茶行瓷行林立，海风与香火气混杂","特色":"茉莉花茶、建窑瓷；巫风神祠多，香火鼎盛","险事":"山民械斗，茶市背后有南洋帮会角力"},
  {"name":"泉州","alias":["刺桐","鲤城"],"region":"华南","kind":"城池","lon":118.578041,"lat":24.901962,"定位":"古港名城，番商云集","风貌":"万国商船泊岸，教堂佛寺清真寺比邻而居","特色":"海上来的奇珍、妈祖庙；港口有海妖的传闻","险事":"海商火并，港里讨生活的人命如草芥"},
  {"name":"京城","alias":["顺天","京师","燕京"],"region":"华北","kind":"城池","lon":116.394201,"lat":39.90172,"定位":"天子脚下，大顺的心脏","风貌":"城墙巍峨，官道如棋盘，禁军巡街，气象森严","特色":"黎家旧地——灭门惨案后，宅邸早已换了主人","险事":"东厂缇骑夜行，说错一句话就是抄家之祸"},
  {"name":"天津","alias":["津门"],"region":"华北","kind":"城池","lon":117.196607,"lat":39.082772,"定位":"海河门户，洋场初开","风貌":"码头、租界、洋广杂货铺，汽灯比京城亮三分","特色":"九国杂处的市面、漕运总汇；码头下有水鬼传闻","险事":"漕帮与洋行争利，火并常在夜里"},
  {"name":"开封","alias":["汴梁","汴京"],"region":"中原","kind":"城池","lon":114.354819,"lat":34.793814,"定位":"黄河边的古城，繁华落尽仍有底蕴","风貌":"城墙层层叠叠，街巷古意森然，黄河渡口繁忙","特色":"灌汤包与夜市灯火；传说城下有前朝王陵","险事":"黄河水患频仍，灾民流民聚集之地是非多"},
  {"name":"洛阳","alias":["西京","洛邑"],"region":"中原","kind":"城池","lon":112.444471,"lat":34.64377,"定位":"千年古都，武学渊源之地","风貌":"牡丹与古刹，武馆比茶馆多","特色":"牡丹花会、名门武馆；白马寺的钟声压着江湖气","险事":"武林各派在此争名，擂台上有生死状"},
  {"name":"太原","alias":["晋阳"],"region":"华北","kind":"城池","lon":112.543112,"lat":37.876958,"定位":"晋地腹心，煤铁与票号之城","风貌":"黄土高墙，驼队与镖车常年不绝","特色":"票号汇通天下、老陈醋；矿洞里有矿难的阴魂传闻","险事":"镖局与响马斗法，山道不太平"},
  {"name":"大同","alias":["平城","云中"],"region":"华北","kind":"城池","lon":113.298053,"lat":40.081966,"定位":"边塞重镇，马市喧嚣","风貌":"城墙厚实，胡汉混杂，风沙与羊肉味","特色":"马市、边军刀口舔血；塞外有马贼与狼群的传闻","险事":"出关即化外，马贼劫队是常事"},
  {"name":"济南","alias":["历下","泉城"],"region":"华北","kind":"城池","lon":116.993073,"lat":36.676928,"定位":"泉城，孔孟之乡的门户","风貌":"家家泉水户户垂杨，茶馆里讲拳的多","特色":"趵突泉、把子肉；城郊有拳师教场","险事":"拳派相争，一言不合就约到城外比武"},
  {"name":"临清","alias":["清源"],"region":"华北","kind":"城池","lon":115.680008,"lat":36.850398,"定位":"运河明珠，漕运咽喉","风貌":"钞关、粮仓、会馆，南北客商挤满长街","特色":"漕帮总舵气象、临清砖；河神庙香火旺","险事":"漕帮内部倾轧，河上夜行船常出事"},
  {"name":"南昌","alias":["洪都","豫章"],"region":"中南","kind":"城池","lon":115.87805,"lat":28.681938,"定位":"赣江首府，书院与窑火并盛","风貌":"滕王阁临江，书院林立，瓷器行当兴盛","特色":"文港毛笔、青花瓷；赣江有夜航船的鬼火传闻","险事":"窑工与窑主积怨，山里有窑匪"},
  {"name":"九江","alias":["浔阳","柴桑"],"region":"中南","kind":"城池","lon":115.980042,"lat":29.72998,"定位":"江湖交汇的码头城","风貌":"鄱阳湖口，帆樯如林，鱼市喧嚣","特色":"鄱阳湖鱼鲜、茶市；湖里有大鼍作祟的传说","险事":"湖匪与水贼出没，行船要拜码头"},
  {"name":"成都","alias":["锦官城","蓉城"],"region":"西南","kind":"城池","lon":104.068074,"lat":30.671946,"定位":"天府之国，蜀锦与剑仙传闻之地","风貌":"茶馆遍地，蜀锦机杼声不断，山影在望","特色":"蜀锦、川戏变脸；青城山有剑仙出没的传闻","险事":"山高林密，官道上有绿林设卡"},
  {"name":"重庆","alias":["渝州","巴郡"],"region":"西南","kind":"城池","lon":106.593036,"lat":29.566923,"定位":"两江交汇的山城","风貌":"吊脚楼依山而建，石阶千级，缆索渡江","特色":"火锅辛辣、码头号子；江雾里有河妖的传闻","险事":"两江航道险恶，滩多水急，翻船是常事"},
  {"name":"广州","alias":["羊城","穗城"],"region":"华南","kind":"城池","lon":113.261785,"lat":23.124723,"定位":"南国都会，海贸第一","风貌":"十三行洋楼与骑楼交错，万国货色满街","特色":"早茶与粤曲、洋货奇珍；海上有鲛人泪的传说","险事":"洋行商战吃人，码头上帮会林立"},
  {"name":"桂林","alias":["桂州","八桂"],"region":"华南","kind":"城池","lon":110.278082,"lat":25.281939,"定位":"山水甲天下的边地之城","风貌":"奇峰秀水，竹筏往来，瘴气在城外","特色":"漓江山水、壮族歌圩；山里有山魈的传闻","险事":"瘴疠之地，生人入山易迷途"},
  {"name":"西安","alias":["长安","西京"],"region":"西北","kind":"城池","lon":108.89305,"lat":34.276971,"定位":"千年古都，关中之魂","风貌":"城墙周正，钟鼓楼对峙，秦腔吼破黄昏","特色":"羊肉泡馍、碑林古拓；城下有前朝地宫传闻","险事":"关中刀客行事剽悍，绿林规矩重"},
  {"name":"兰州","alias":["金城"],"region":"西北","kind":"城池","lon":103.790054,"lat":36.057974,"定位":"黄河第一桥之城，丝路西去","风貌":"黄河穿城，羊皮筏子渡河，驼铃声远","特色":"牛肉面、黄河蜜瓜；河心有镇河铁牛","险事":"出关西去多风沙，马贼与狼群同行"},
  {"name":"昆明","alias":["滇池","春城"],"region":"西南","kind":"城池","lon":102.69744,"lat":25.042859,"定位":"高原明珠，四季如春","风貌":"滇池烟波，花市四季不歇，异族服饰斑斓","特色":"山茶花、过桥米线；滇池有龙君的传说","险事":"山高路远，夷汉之争时有发生"},
  {"name":"贵阳","alias":["筑城"],"region":"西南","kind":"城池","lon":106.718093,"lat":26.581989,"定位":"山中之城，瘴气与苗寨环绕","风貌":"城在山上，山在城里，雨多雾浓","特色":"酸汤鱼、蜡染；苗寨蛊术的传闻真真假假","险事":"深山多蛊毒与瘴气，外人乱闯易出事"},
  {"name":"盛京","alias":["奉天","沈阳"],"region":"东北","kind":"城池","lon":123.448028,"lat":41.806925,"定位":"关外第一城，苦寒中的繁华","风貌":"城墙披雪，皮货马队进城，酒肆烧刀子最烈","特色":"人参貂皮乌拉草、马市；雪夜有白毛风的传说","险事":"关外马贼成群，出城百里即无人烟"},
  {"name":"长白山","alias":[],"region":"东北","kind":"山川","lon":128.005,"lat":41.991,"定位":"关外圣山","风貌":"雪峰耸立，林海茫茫","特色":"人参貂皮的传说","险事":"雪夜迷途，白毛风吞人"},
  {"name":"松花江","alias":[],"region":"东北","kind":"河流","lon":132.5176,"lat":47.699,"定位":"东北水脉","风貌":"江水蜿蜒，冰封半载","特色":"渔猎为生","险事":"开江时节，冰排奔涌"},
  {"name":"兴安岭","alias":[],"region":"东北","kind":"山川","lon":123.1567383,"lat":49.3823728,"定位":"关外林海","风貌":"原始密林绵延千里","特色":"采参人与猎户的传说","险事":"密林迷路，野兽出没"},
  {"name":"关外马市","alias":[],"region":"东北","kind":"县城","lon":123.898028,"lat":42.056925,"定位":"边地马市","风貌":"皮货马队交汇","特色":"塞外奇货","险事":"马贼环伺，强买强卖"},
  {"name":"泰山","alias":[],"region":"华北","kind":"山川","lon":117.1075,"lat":36.25583333,"定位":"五岳之首","风貌":"帝王封禅之地","特色":"香客与挑山工不绝","险事":"夜攀险道，松涛惊心"},
  {"name":"黄河渡口","alias":[],"region":"华北","kind":"河流","lon":116.893073,"lat":36.796927999999994,"定位":"黄河老渡口","风貌":"摆渡人与过客","特色":"南北往来必经","险事":"水患频仍，渡船倾覆"},
  {"name":"燕山","alias":[],"region":"华北","kind":"山川","lon":120,"lat":41,"定位":"京畿北屏","风貌":"关隘与长城","特色":"边军戍守","险事":"山道劫匪出没"},
  {"name":"海河","alias":[],"region":"华北","kind":"河流","lon":117.71666667,"lat":38.95,"定位":"津门水脉","风貌":"码头漕运","特色":"九河下梢","险事":"水患与帮会纷争"},
  {"name":"五台山","alias":[],"region":"华北","kind":"宗门","lon":113.56472222,"lat":39.07916667,"定位":"佛门圣地","风貌":"古刹清凉","特色":"香火鼎盛","险事":"山路崎岖，风雪难行"},
  {"name":"华山","alias":[],"region":"西北","kind":"山川","lon":110.08333333,"lat":34.48333333,"定位":"奇险天下第一山","风貌":"剑客论剑之地","特色":"险道与云海","险事":"长空栈道，一失足成千古恨"},
  {"name":"潼关","alias":[],"region":"西北","kind":"县城","lon":110.286,"lat":34.606,"定位":"关中门户","风貌":"一夫当关万夫莫开","特色":"兵家必争","险事":"关隘森严，盘查严密"},
  {"name":"祁连山","alias":[],"region":"西北","kind":"山川","lon":98.53333333,"lat":39.2,"定位":"西北屏障","风貌":"雪峰连绵","特色":"牧马与仙草","险事":"狼群与风雪"},
  {"name":"渭水","alias":[],"region":"西北","kind":"河流","lon":110.28888889,"lat":34.61166667,"定位":"关中水脉","风貌":"八百里秦川","特色":"帝王陵寝","险事":"水患与盗墓贼"},
  {"name":"终南山","alias":[],"region":"西北","kind":"秘地","lon":108.999,"lat":33.933,"定位":"道门隐世之地","风貌":"洞天福地","特色":"隐士高人","险事":"寻仙者迷途难返"},
  {"name":"嵩山","alias":[],"region":"中原","kind":"山川","lon":112.934647,"lat":34.472416,"定位":"少林所在","风貌":"武学圣地","特色":"禅武合一","险事":"少林武僧，山门森严"},
  {"name":"洛水","alias":[],"region":"中原","kind":"河流","lon":113.07,"lat":34.8379,"定位":"古都水脉","风貌":"伊洛平原","特色":"文人雅集","险事":"水患与龙脉传说"},
  {"name":"邙山","alias":[],"region":"中原","kind":"山川","lon":112.84854108520604,"lat":34.76179176366778,"定位":"洛阳北邙","风貌":"帝陵累累","特色":"王气与鬼气","险事":"盗墓与阴兵传闻"},
  {"name":"龙门石窟","alias":[],"region":"中原","kind":"秘地","lon":112.46972222,"lat":34.55555556,"定位":"伊河石壁佛龛","风貌":"万佛凿壁","特色":"北魏遗刻","险事":"崖壁陡峭，失足无救"},
  {"name":"少林寺","alias":[],"region":"中原","kind":"宗门","lon":112.935396,"lat":34.508141,"定位":"禅宗祖庭","风貌":"武学圣地","特色":"禅武合一","险事":"闯山者无功而返"},
  {"name":"青城山","alias":[],"region":"西南","kind":"宗门","lon":103.5577829,"lat":30.910499,"定位":"道教圣地","风貌":"剑仙传闻之地","特色":"幽静深邃","险事":"山道幽深，迷雾锁人"},
  {"name":"峨眉山","alias":[],"region":"西南","kind":"宗门","lon":103.3325,"lat":29.51972222,"定位":"佛门圣地","风貌":"云海佛光","特色":"金顶祥瑞","险事":"金顶云海，山势险峻"},
  {"name":"蜀道","alias":[],"region":"西南","kind":"山川","lon":105.56333333,"lat":32.215,"定位":"古栈道","风貌":"山险水急","特色":"行路难","险事":"栈道艰险，落石惊心"},
  {"name":"都江堰","alias":[],"region":"西南","kind":"遗址","lon":103.60527778,"lat":31.00166667,"定位":"秦代水利","风貌":"鱼嘴分水","特色":"天府之源","险事":"洪水季节，江涛汹涌"},
  {"name":"剑阁","alias":[],"region":"西南","kind":"县城","lon":105.56333333,"lat":32.215,"定位":"蜀道咽喉","风貌":"剑门关隘","特色":"一夫当关","险事":"绿林设卡"},
  {"name":"苗疆秘寨","alias":[],"region":"西南","kind":"村子","lon":105.618093,"lat":26.281989,"定位":"深山苗寨","风貌":"吊脚楼与蛊术","特色":"巫蛊传说","险事":"外人误闯蛊瘴"},
  {"name":"武当山","alias":[],"region":"中南","kind":"宗门","lon":111.003889,"lat":32.400833,"定位":"道教名山","风貌":"太极拳发源","特色":"清修之地","险事":"山高林密，道门清修"},
  {"name":"洞庭湖","alias":[],"region":"中南","kind":"河流","lon":112.95,"lat":29.31,"定位":"云梦大泽","风貌":"水贼与渔家","特色":"烟波浩渺","险事":"湖匪与风浪"},
  {"name":"衡山","alias":[],"region":"中南","kind":"山川","lon":112.6847,"lat":27.3017,"定位":"南岳","风貌":"云雾祝融峰","特色":"寿岳传说","险事":"山道湿滑"},
  {"name":"鄱阳湖","alias":[],"region":"中南","kind":"河流","lon":116.28333333,"lat":29.08333333,"定位":"赣北巨泽","风貌":"湖汊纵横","特色":"大鼍作祟传说","险事":"湖匪出没"},
  {"name":"龙虎山","alias":[],"region":"中南","kind":"宗门","lon":116.95833333333,"lat":28.113611111111,"定位":"道教祖庭","风貌":"丹霞洞天","特色":"天师道法","险事":"山门禁地"},
  {"name":"太湖","alias":[],"region":"江南","kind":"山川","lon":120.13333333,"lat":31.23333333,"定位":"江南的大湖","风貌":"岛屿棋布，帆影点点","特色":"渔家与船娘讨生活","险事":"湖匪与水鬼传说"},
  {"name":"大运河","alias":[],"region":"江南","kind":"河流","lon":120.13472222,"lat":30.32047222,"定位":"官河干道","风貌":"火轮船与木船并行","特色":"南北漕运动脉","险事":"漕帮倾轧，夜行船险"},
  {"name":"城外竹林","alias":[],"region":"江南","kind":"山川","lon":120.253039,"lat":31.536942,"定位":"无锡城郊竹林","风貌":"竹影婆娑","特色":"几座旧坟隐于其间","险事":"旧坟阴森，夜行心惊"},
  {"name":"盘山寨","alias":[],"region":"江南","kind":"山寨","lon":120.16803900000001,"lat":31.641942,"定位":"城外绿林山寨","风貌":"依山而建，戒备森严","特色":"劫富济贫也好，剪径为生也罢","险事":"剪径强人，过往商旅心惊"},
  {"name":"柳巷村","alias":[],"region":"江南","kind":"村子","lon":120.263039,"lat":31.506942000000002,"定位":"城外小村","风貌":"白墙黛瓦，桑田鸡犬","特色":"踏青歇脚之处","险事":"此处安稳，桑田鸡犬"},
  {"name":"钱塘江","alias":[],"region":"江南","kind":"河流","lon":120.6889,"lat":30.3794,"定位":"东南名江","风貌":"江潮奔涌","特色":"八月十八潮","险事":"潮头吞人"},
  {"name":"仇组织江南分舵","alias":[],"region":"江南","kind":"山寨","lon":120.273039,"lat":31.561942000000002,"定位":"江南暗处据点","风貌":"寻常院落暗藏杀机","特色":"江湖杀手的门路","险事":"靠近者命悬一线"},
  {"name":"姑苏城外村落","alias":[],"region":"江南","kind":"村子","lon":120.558071,"lat":31.252423999999998,"定位":"水乡渔村","风貌":"白墙黛瓦依水而建","特色":"采菱捕鱼","险事":"风调雨顺，少有凶险"},
  {"name":"武夷山","alias":[],"region":"华南","kind":"山川","lon":117.68333333,"lat":27.71666667,"定位":"茶山连绵","风貌":"岩茶之乡","特色":"九曲溪流","险事":"山高林密，蛇虫出没"},
  {"name":"南海","alias":[],"region":"华南","kind":"河流","lon":113,"lat":12,"定位":"海贸门户","风貌":"鲛人泪的传说","特色":"万国商船","险事":"风暴与海贼"},
  {"name":"罗浮山","alias":[],"region":"华南","kind":"宗门","lon":114,"lat":23.3,"定位":"岭南道门","风貌":"洞天福地","特色":"葛洪炼丹传说","险事":"山路幽深"},
  {"name":"漓江","alias":[],"region":"华南","kind":"河流","lon":110.64,"lat":24.6301,"定位":"桂北名水","风貌":"奇峰倒影","特色":"山水甲天下","险事":"竹筏遇急流"},
  {"name":"海港渔村","alias":[],"region":"华南","kind":"村子","lon":113.761785,"lat":22.524722999999998,"定位":"南海渔村","风貌":"渔船桅杆林立","特色":"鲛人泪传说","险事":"风暴与海寇"},
];

const merc = (lat:number) => Math.log(Math.tan(Math.PI/4+lat*Math.PI/360));
export default function Gazetteer({player,lian}:{player:string; lian:string}) {
  const image=useSRWorld().assetUrl('sr-asset://assets/map/national.webp');
  const [region,setRegion]=useState(''), [search,setSearch]=useState(''), [kind,setKind]=useState('');
  const local=places.find(p => [p.name,...p.alias].some(n => player.includes(n)));
  const [name,select]=useState(local?.name ?? '无锡'), [zoom,setZoom]=useState(1);
  const viewport=React.useRef<HTMLDivElement>(null);
  const plane=React.useRef<HTMLDivElement>(null);
  const [width,measure]=useState(500);
  React.useLayoutEffect(()=>{
    const target=plane.current;
    if(!target)return;
    const resize=()=>measure(target.clientWidth);
    resize();const observer=new ResizeObserver(resize);observer.observe(target);
    return ()=>observer.disconnect();
  },[]);
  const drag=React.useRef<{x:number;y:number;left:number;top:number}|null>(null);
  const place=places.find(p => p.name===name)!;
  const visible=places.filter(p => (!region || p.region===region) && (!kind || p.kind===kind) && [p.name,...p.alias].some(n=>n.includes(search.trim())));
  const position=(p:Place)=>({x:(p.lon-68)/74,y:(merc(56)-merc(p.lat))/(merc(56)-merc(6))});
  const clusters:{x:number;y:number;points:Place[]}[]=[];
  for(const point of visible){
    const {x,y}=position(point);
    const near=clusters.find(c=>Math.hypot((c.x-x)*width,(c.y-y)*width*1147/1371)<21);
    if(near)near.points.push(point);else clusters.push({x,y,points:[point]});
  }
  function center(x:number,y:number) {
    requestAnimationFrame(()=>{const v=viewport.current,p=plane.current;if(v&&p)v.scrollTo({
      left:p.offsetLeft+x*p.clientWidth-v.clientWidth/2,top:p.offsetTop+y*p.clientHeight-v.clientHeight/2
    });});
  }
  function pick(p:Place) { select(p.name); const {x,y}=position(p);center(x,y); }
  return <><p>玩家在{player || '未知地点'}，黎安在{lian || '未知地点'}。</p>
    <div className="jh-tools"><input aria-label="搜索地点" placeholder="地名或别称" value={search} onChange={e=>setSearch(e.target.value)}/>
      <select aria-label="分区" value={region} onChange={e=>setRegion(e.target.value)}><option value="">全国八区</option>{[...new Set(places.map(p=>p.region))].map(r=><option key={r}>{r}</option>)}</select>
      <select aria-label="地点类型" value={kind} onChange={e=>setKind(e.target.value)}><option value="">全部类型</option>{[...new Set(places.map(p=>p.kind))].map(k=><option key={k}>{k}</option>)}</select></div>
    <div className="jh-tools"><button disabled={zoom<=1} onClick={()=>setZoom(Math.max(1,zoom-1))}>缩小</button><button disabled={zoom>=6} onClick={()=>setZoom(Math.min(6,zoom+1))}>放大</button>
      <button onClick={()=>{setZoom(1);setRegion('');setKind('');setSearch('');}}>全国</button></div>
    <div className="jh-map" ref={viewport} tabIndex={0} aria-label="大顺坤舆图，可拖动或滚动" onPointerDown={e=>{
      if(e.pointerType!=='mouse'||(e.target as HTMLElement).closest('button'))return;
      const el=e.currentTarget;drag.current={x:e.clientX,y:e.clientY,left:el.scrollLeft,top:el.scrollTop};el.setPointerCapture(e.pointerId);
    }} onPointerMove={e=>{if(drag.current){e.currentTarget.scrollLeft=drag.current.left+drag.current.x-e.clientX;e.currentTarget.scrollTop=drag.current.top+drag.current.y-e.clientY;}}}
      onPointerUp={()=>{drag.current=null;}} onLostPointerCapture={()=>{drag.current=null;}}>
      <div ref={plane} style={{position:'relative',marginInline:'auto',width:'min('+(100*zoom)+'%, '+(53.78*zoom)+'dvh)',aspectRatio:'1371 / 1147'}}>
        {image && <img draggable={false} src={image} alt="大顺全国水墨地图"/>}
        {clusters.map(({x,y,points})=>{
          const first=points[0],label=points.map(p=>p.name).join('、');
          return <button key={first.name} className="jh-pin" title={label} aria-label={label} aria-pressed={points.some(p=>p.name===name)}
            onClick={()=>{if(points.length>1 && zoom<6){setZoom(Math.min(zoom*2,6));center(x,y);}else pick(first);}}
            style={{left:(x*100)+'%',top:(y*100)+'%'}}>{points.length>1?points.length:first.name===name?name:'•'}</button>;
        })}
      </div></div>
    <small>底图依据 Natural Earth，原卡水墨重绘。浏览舆图不会移动人物。</small>
    <label>地点（{visible.length}）<select value={visible.some(p=>p.name===name)?name:''} onChange={e=>{const p=visible.find(p=>p.name===e.target.value);if(p)pick(p);}}>
      <option value="">选择地点</option>{visible.map(p=><option key={p.name}>{p.name}</option>)}</select></label>
    <h3>{name} · {place.region}</h3>{place.alias.length>0&&<p>别称　{place.alias.join('、')}</p>}
    <dl>{columns.map(key=><React.Fragment key={key}><dt>{key}</dt><dd>{place[key]}</dd></React.Fragment>)}</dl>
  </>;
}
