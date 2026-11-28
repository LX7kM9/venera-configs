/** @type {import('./_venera_.js')} */
// 国漫网（www.guomanwang.com）Venera / Venera-Next 漫画源
//
// 站点结构（2026-11 实测）：
//   列表页：/category/、/category/list/<1-4>、/category/tags/<标签id>、/category/finish/<1|2>
//          分页统一为在路径末尾加 /page/<n>
//   详情页：/<漫画id>
//   阅读页：/<漫画id>/<章节id>.html
//   图片地址在阅读页的 `params = '...'` 里，AES-128-CBC 加密：
//           key = 9S8$vJnU2ANeSRoF，前 16 字节为 IV，其余为密文
//   搜索页：/search?key=<关键词>（需带浏览器的 Accept 头，否则站点返回 JSON“搜索繁忙”）
//
// 本版修复：
//   1) 发现页 404：旧版把 multiPartPage 的 load 当成带页码的分页接口，实际拿到 page=undefined，
//      请求变成了 /page/undefined/。现在按首页的分栏（国产/日本/韩国/欧美）返回，不依赖页码。
//   2) 分类页改为两级：一级页只放分类（全部/国产/日本/韩国/欧美），
//      点进分类后才是二级页（标签 827 个 + 进度 连载/完结），避免把标签墙堆在一级页。
//      标签名已做 HTML 实体解码（如 &#40;JK&#41; -> (JK)、&middot; -> ·）。
//   3) 详情/阅读/搜索全部按站点真实结构重写：详情页 /<id>，章节 /<id>/<ep>.html，
//      阅读页解密 params 取得图片，图片加载自动带 Referer（站点有防盗链）。
//   4) 详情页返回 url，支持 App 的“分享/复制链接”；comic.link 支持识别本站详情/章节链接，
//      在搜索框粘贴链接或从外部打开链接时可直接跳到漫画详情；comic.idMatch 支持纯数字 ID 直达。

const GW_UA =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

const GW_ACCEPT =
  "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8";

// 站点“按标签”列表：[名称, 标签 id]，顺序沿用站点分类页；名称已做 HTML 实体解码
const GW_TAGS = [
  ["科幻", "867"],
  ["后宫", "868"],
  ["机甲", "869"],
  ["都市", "870"],
  ["恋爱生活", "871"],
  ["恋爱", "873"],
  ["其他", "874"],
  ["推理悬疑", "875"],
  ["魔法", "876"],
  ["奇幻", "877"],
  ["异世界", "878"],
  ["滑稽搞笑", "879"],
  ["重生", "880"],
  ["励志", "881"],
  ["浪漫", "882"],
  ["逆袭", "883"],
  ["脑洞", "884"],
  ["日常", "885"],
  ["热血机战", "886"],
  ["魔法/奇幻", "887"],
  ["武侠经典", "888"],
  ["韩漫", "889"],
  ["小说改编", "890"],
  ["穿越", "891"],
  ["非现代", "892"],
  ["大女主", "893"],
  ["腹黑", "894"],
  ["校园", "895"],
  ["剧情", "896"],
  ["爱情", "897"],
  ["玄幻", "899"],
  ["复仇", "898"],
  ["惊悚/悬疑", "900"],
  ["治愈", "901"],
  ["搞笑", "902"],
  ["总裁", "903"],
  ["浪漫爱情", "905"],
  ["冒险", "904"],
  ["动作", "906"],
  ["爆笑", "907"],
  ["热血", "908"],
  ["黑道", "909"],
  ["恐怖", "910"],
  ["惊悚", "911"],
  ["萌系", "912"],
  ["橘味", "913"],
  ["纯爱", "914"],
  ["生活", "915"],
  ["少女", "918"],
  ["漫客栈", "919"],
  ["霸总", "920"],
  ["宫廷", "921"],
  ["奇幻冒险", "922"],
  ["魔幻", "923"],
  ["纯情少女", "924"],
  ["百合", "925"],
  ["女强", "926"],
  ["魔法奇幻", "927"],
  ["媲美金城武", "928"],
  ["花美男", "929"],
  ["死亡", "930"],
  ["追杀", "931"],
  ["美少女", "932"],
  ["宅系", "933"],
  ["西幻", "934"],
  ["欧风", "935"],
  ["完整版", "936"],
  ["唯美", "937"],
  ["职场", "938"],
  ["橘系", "939"],
  ["武侠格斗", "940"],
  ["长条", "941"],
  ["古风", "942"],
  ["玄幻科幻", "943"],
  ["侦探推理", "944"],
  ["青春", "945"],
  ["豪快", "946"],
  ["武侠", "947"],
  ["养成", "948"],
  ["生活漫画", "949"],
  ["非H", "950"],
  ["完结", "951"],
  ["女性向", "952"],
  ["复仇行动", "953"],
  ["完局", "954"],
  ["中文", "955"],
  ["游戏", "956"],
  ["连载", "957"],
  ["丧尸", "958"],
  ["格斗", "959"],
  ["脊背发凉", "960"],
  ["午夜读物", "961"],
  ["契约关系", "962"],
  ["皇室/贵族", "963"],
  ["亲情", "964"],
  ["连载中", "965"],
  ["爱妻", "966"],
  ["死神", "967"],
  ["台版", "968"],
  ["帅气女", "969"],
  ["条漫", "970"],
  ["正剧", "971"],
  ["精英女主", "972"],
  ["纯情女主", "973"],
  ["呆萌男主", "974"],
  ["西洋风", "975"],
  ["感性", "977"],
  ["高智商女主", "976"],
  ["温柔女主", "978"],
  ["校园霸凌", "979"],
  ["谈判", "980"],
  ["肉体", "981"],
  ["伦理", "982"],
  ["其它", "983"],
  ["纯情", "984"],
  ["剧情向", "985"],
  ["欲望", "986"],
  ["戏剧", "987"],
  ["调教", "988"],
  ["影视化", "989"],
  ["韩国", "990"],
  ["血腥", "991"],
  ["怪物", "992"],
  ["古代", "993"],
  ["吸血鬼", "994"],
  ["人外", "995"],
  ["美食", "996"],
  ["婚姻", "997"],
  ["清水向", "998"],
  ["高冷男主", "999"],
  ["정다혜", "1000"],
  ["契约结婚", "1001"],
  ["系统", "1002"],
  ["이금산", "1003"],
  ["修仙", "1004"],
  ["金手指", "1005"],
  ["巨乳", "1006"],
  ["足控", "1007"],
  ["三角关系", "1008"],
  ["悬疑", "1009"],
  ["异能·超能力", "1010"],
  ["도막", "1011"],
  ["性转", "1012"],
  ["王公贵族", "1013"],
  ["西洋古风", "1014"],
  ["샐러맨", "1015"],
  ["奇幻爱情", "1016"],
  ["少年", "1017"],
  ["全彩", "1018"],
  ["现代", "1019"],
  ["박미남", "1020"],
  ["动作冒险", "1021"],
  ["45话缺资源", "1022"],
  ["现代/职场", "1023"],
  ["战斗", "1024"],
  ["已完结", "1025"],
  ["穿书", "1026"],
  ["国漫", "1027"],
  ["年下", "1028"],
  ["日本", "1029"],
  ["音乐", "1030"],
  ["恐怖惊悚", "1031"],
  ["轻小说", "1032"],
  ["本子", "1033"],
  ["医生", "1034"],
  ["呆萌女主", "1035"],
  ["单恋", "1036"],
  ["学姐学妹", "1037"],
  ["平凡女主", "1038"],
  ["파이", "1039"],
  ["耽美", "1040"],
  ["偶像", "1041"],
  ["娱乐圈", "1042"],
  ["独特", "1043"],
  ["成长", "1044"],
  ["神鬼", "1045"],
  ["暴力", "1046"],
  ["兄弟情", "1047"],
  ["双子", "1048"],
  ["生存", "1049"],
  ["转生", "1050"],
  ["逆后宫", "1051"],
  ["고야", "1052"],
  ["青年", "1053"],
  ["暗恋", "1054"],
  ["追妻火葬场", "1056"],
  ["竞技", "1055"],
  ["霸道攻", "1057"],
  ["育儿", "1058"],
  ["后悔攻", "1059"],
  ["怀孕", "1060"],
  ["偏执攻", "1061"],
  ["漫画内容混乱待整理", "1062"],
  ["部分缺图", "1063"],
  ["创伤女主", "1064"],
  ["直球女主", "1065"],
  ["创伤男主", "1066"],
  ["희원", "1067"],
  ["纯情男主", "1068"],
  ["重逢", "1069"],
  ["네치", "1070"],
  ["王族·贵族", "1071"],
  ["앤트스튜디오", "1072"],
  ["误会", "1073"],
  ["误解", "1074"],
  ["演艺圈", "1075"],
  ["甜到蛀牙", "1076"],
  ["活泼开朗女主", "1077"],
  ["虐心", "1078"],
  ["异能", "1079"],
  ["紧张刺激", "1080"],
  ["末日", "1081"],
  ["僵尸", "1082"],
  ["杀手", "1083"],
  ["可爱", "1084"],
  ["甜蜜", "1085"],
  ["高甜", "1086"],
  ["幻想", "1087"],
  ["爽感", "1088"],
  ["悬疑推理", "1089"],
  ["哨向", "1090"],
  ["病娇", "1091"],
  ["复活", "1092"],
  ["财阀", "1093"],
  ["知音漫客", "1094"],
  ["燃向", "1095"],
  ["少男", "1096"],
  ["历史", "1097"],
  ["漫改", "1098"],
  ["异形", "1099"],
  ["古装", "1100"],
  ["言情", "1101"],
  ["蔷薇", "1102"],
  ["战争", "1103"],
  ["修真", "1104"],
  ["推理", "1105"],
  ["惊奇", "1106"],
  ["新作", "1107"],
  ["真人", "1108"],
  ["飒漫画", "1109"],
  ["灵异", "1110"],
  ["独家", "1111"],
  ["社会", "1112"],
  ["神仙", "1113"],
  ["青少年", "1114"],
  ["猎奇", "1115"],
  ["伪娘", "1116"],
  ["少儿", "1117"],
  ["神界漫画", "1118"],
  ["梦骑士", "1119"],
  ["男神", "1120"],
  ["末世", "1121"],
  ["恶搞", "1122"],
  ["狠西游", "1123"],
  ["西游记", "1124"],
  ["青青树", "1125"],
  ["萌", "1126"],
  ["宠婚", "1127"],
  ["新妻", "1128"],
  ["体育", "1129"],
  ["明星", "1130"],
  ["有趣岛", "1131"],
  ["妖怪", "1132"],
  ["惊险", "1133"],
  ["魂穿", "1134"],
  ["仙侠", "1135"],
  ["古风穿越", "1136"],
  ["神豪", "1137"],
  ["警匪", "1138"],
  ["黑暗", "1139"],
  ["改编", "1140"],
  ["暖萌", "1141"],
  ["耽美爱情", "1142"],
  ["逗比", "1143"],
  ["宫斗", "1144"],
  ["神魔", "1145"],
  ["暗黑", "1146"],
  ["装逼", "1147"],
  ["架空世界", "1148"],
  ["彩虹", "1149"],
  ["男生", "1150"],
  ["经典", "1151"],
  ["神话", "1152"],
  ["运动", "1153"],
  ["女生", "1154"],
  ["画册", "1155"],
  ["马尾", "1156"],
  ["权斗", "1157"],
  ["智斗", "1158"],
  ["巨尻", "1159"],
  ["萝莉", "1160"],
  ["甜宠", "1161"],
  ["架空", "1162"],
  ["诡异", "1163"],
  ["宫斗生子", "1164"],
  ["商战", "1165"],
  ["宅斗", "1166"],
  ["幽默", "1167"],
  ["美型", "1168"],
  ["热血/冒险", "1169"],
  ["国慢", "1170"],
  ["眼镜", "1171"],
  ["玄幻言情", "1172"],
  ["古代言情", "1173"],
  ["玄幻脑洞", "1174"],
  ["悬疑脑洞", "1175"],
  ["团宠", "1176"],
  ["现代言情", "1177"],
  ["欢乐向", "1178"],
  ["冒险热血", "1179"],
  ["裸足", "1180"],
  ["直播", "1181"],
  ["悬疑灵异", "1182"],
  ["古言脑洞", "1183"],
  ["都市异能", "1184"],
  ["都市脑洞", "1185"],
  ["现言脑洞", "1186"],
  ["内衣", "1187"],
  ["寄生", "1188"],
  ["少年热血 武侠格斗", "1189"],
  ["少年热血", "1190"],
  ["武侠格斗 科幻魔幻", "1191"],
  ["虐恋", "1192"],
  ["反套路", "1193"],
  ["无节操", "1194"],
  ["电竞", "1195"],
  ["权谋", "1196"],
  ["女神", "1197"],
  ["幽默搞笑", "1198"],
  ["投稿", "1199"],
  ["宠兽", "1200"],
  ["科幻未来", "1201"],
  ["日漫", "1202"],
  ["少女爱情", "1203"],
  ["乙女", "1204"],
  ["禁书目录", "1205"],
  ["长篇", "1206"],
  ["无H内容", "1207"],
  ["古利特", "1208"],
  ["体育竞技", "1209"],
  ["后宫闪光", "1210"],
  ["妹妹", "1211"],
  ["奇幻/魔幻", "1212"],
  ["长筒丝袜", "1213"],
  ["连裤丝袜", "1214"],
  ["恐怖灵异", "1215"],
  ["穿越时空", "1216"],
  ["同人", "1217"],
  ["性转换", "1218"],
  ["兽耳娘", "1219"],
  ["双马尾", "1220"],
  ["情趣内衣", "1221"],
  ["クリスタルな洋介", "1222"],
  ["单行本", "1223"],
  ["生肉", "1224"],
  ["恋爱喜剧", "1225"],
  ["女高中生(JK)", "1226"],
  ["黑长直", "1227"],
  ["旗袍", "1228"],
  ["校服", "1229"],
  ["手铐", "1230"],
  ["玛丽苏", "1231"],
  ["黑帮 / 黑道", "1232"],
  ["非人类", "1233"],
  ["节操", "1234"],
  ["女仆", "1235"],
  ["熟女", "1236"],
  ["人妻", "1237"],
  ["丰满", "1238"],
  ["兽耳", "1239"],
  ["过膝袜", "1240"],
  ["群交", "1241"],
  ["透视", "1242"],
  ["阿黑颜", "1243"],
  ["劈腿", "1244"],
  ["肛交", "1245"],
  ["3P/多P", "1246"],
  ["性玩具", "1247"],
  ["女性支配", "1248"],
  ["唯一的男性", "1249"],
  ["捆绑", "1251"],
  ["抖M", "1250"],
  ["学生", "1252"],
  ["贫乳", "1253"],
  ["学校泳装 / 死库水", "1254"],
  ["偷窥", "1255"],
  ["运动服", "1256"],
  ["泳装", "1257"],
  ["健气攻", "1258"],
  ["兄弟", "1259"],
  ["执著攻", "1260"],
  ["天然受", "1261"],
  ["年龄差", "1262"],
  ["同居", "1263"],
  ["年下攻", "1264"],
  ["鬼怪", "1265"],
  ["死后世界", "1266"],
  ["伪娘哲学", "1267"],
  ["男高中生(DK)", "1268"],
  ["致郁", "1269"],
  ["女装", "1270"],
  ["群像", "1271"],
  ["怪物女孩", "1272"],
  ["皮物", "1273"],
  ["触手", "1274"],
  ["狐娘", "1275"],
  ["援交", "1276"],
  ["女高中生", "1277"],
  ["原神", "1278"],
  ["勾引", "1279"],
  ["福利", "1280"],
  ["淫乱享乐", "1281"],
  ["柑奈まち", "1282"],
  ["职业女性", "1283"],
  ["工具书", "1284"],
  ["耽美人生", "1285"],
  ["手套", "1286"],
  ["四格", "1287"],
  ["见本", "1288"],
  ["小说", "1289"],
  ["犬娘", "1290"],
  ["军服", "1291"],
  ["鬼族", "1292"],
  ["乱伦", "1293"],
  ["强暴", "1294"],
  ["露出", "1295"],
  ["猫女", "1296"],
  ["日文", "1297"],
  ["马娘", "1298"],
  ["项圈", "1299"],
  ["遮眼", "1300"],
  ["妖精", "1301"],
  ["重口", "1302"],
  ["药物", "1303"],
  ["巫女", "1304"],
  ["排泄", "1305"],
  ["女巫", "1306"],
  ["足の恋", "1307"],
  ["怪癖", "1308"],
  ["裤袜", "1309"],
  ["浴衣", "1310"],
  ["放尿", "1311"],
  ["伤疤", "1312"],
  ["护士", "1313"],
  ["短裤", "1314"],
  ["虐待", "1315"],
  ["兄妹", "1316"],
  ["兽娘", "1317"],
  ["换身", "1318"],
  ["出汗", "1319"],
  ["丸吞", "1320"],
  ["黑肉", "1321"],
  ["口交", "1322"],
  ["虐杀", "1323"],
  ["催眠", "1324"],
  ["转化", "1325"],
  ["画集", "1326"],
  ["出轨", "1327"],
  ["豪门", "1328"],
  ["港漫", "1329"],
  ["滑稽", "1330"],
  ["幽灵", "1331"],
  ["超乳", "1332"],
  ["乳汁", "1333"],
  ["束缚", "1334"],
  ["老师", "1335"],
  ["青年漫", "1336"],
  ["狐女", "1337"],
  ["和服", "1338"],
  ["蛇女", "1339"],
  ["运动短裤", "1340"],
  ["禁漫书库", "1341"],
  ["禁漫汉化组", "1342"],
  ["极力推荐", "1343"],
  ["魅魔", "1344"],
  ["比基尼", "1345"],
  ["转世", "1346"],
  ["柚树ちひろ", "1347"],
  ["异种族", "1348"],
  ["宅男", "1349"],
  ["冰释前嫌", "1350"],
  ["藤松盟", "1351"],
  ["短篇", "1352"],
  ["召唤", "1353"],
  ["大小姐", "1354"],
  ["女扮男装", "1355"],
  ["恶役千金", "1356"],
  ["秋山シノ", "1357"],
  ["近亲相交: 父", "1358"],
  ["近亲相交: 女", "1359"],
  ["人渣", "1360"],
  ["架空历史", "1361"],
  ["森山絵凪", "1362"],
  ["侦探", "1363"],
  ["さき宛", "1364"],
  ["师生", "1365"],
  ["恋物癖", "1366"],
  ["禁断·背德", "1367"],
  ["加々见絵里", "1368"],
  ["侦探/犯罪", "1369"],
  ["くりゅうあくあ", "1370"],
  ["反差", "1371"],
  ["办公室恋情", "1372"],
  ["排球少年", "1373"],
  ["百合花园", "1374"],
  ["精灵", "1375"],
  ["雪女", "1376"],
  ["姐姐系", "1377"],
  ["天使 / 恶魔", "1378"],
  ["姐姐", "1379"],
  ["正太", "1380"],
  ["冒险 / 探险", "1381"],
  ["夫妻", "1382"],
  ["林マキ", "1383"],
  ["青梅竹马", "1384"],
  ["水手服", "1385"],
  ["制服", "1386"],
  ["辣妹", "1387"],
  ["动画化", "1388"],
  ["骑士", "1389"],
  ["傲娇", "1390"],
  ["无口", "1391"],
  ["釜田", "1392"],
  ["猫耳娘", "1393"],
  ["菲H", "1394"],
  ["魔物娘", "1395"],
  ["车王", "1396"],
  ["幸德秋良与以北汉化", "1397"],
  ["音乐舞蹈", "1398"],
  ["探险", "1399"],
  ["无男性", "1400"],
  ["女王 / 公主", "1401"],
  ["少年热血 科幻魔幻", "1402"],
  ["幽默爆笑", "1403"],
  ["游戏竞技", "1404"],
  ["科幻魔幻", "1405"],
  ["女忍", "1406"],
  ["紧身衣", "1407"],
  ["おいば花歩", "1408"],
  ["上司·部下", "1409"],
  ["喜剧", "1410"],
  ["关于我转生成为史莱姆这件事", "1411"],
  ["史莱姆", "1412"],
  ["人外娘", "1413"],
  ["CG杂图", "1414"],
  ["原神:可莉", "1415"],
  ["原神: 纳西妲", "1416"],
  ["丁真", "1417"],
  ["溺爱", "1418"],
  ["黑深残", "1419"],
  ["自慰", "1420"],
  ["素股", "1421"],
  ["女大学生(JD)", "1422"],
  ["无H", "1423"],
  ["怪物女", "1424"],
  ["圆神领域", "1425"],
  ["魔法少女", "1426"],
  ["天才少女", "1427"],
  ["年上攻", "1428"],
  ["忠犬受", "1429"],
  ["生肉长篇", "1430"],
  ["奥特曼", "1431"],
  ["设定集", "1432"],
  ["小林家的龙女仆", "1433"],
  ["小林家的龙女仆: 神奈", "1434"],
  ["女狐", "1435"],
  ["东方", "1436"],
  ["森川侑", "1437"],
  ["伟大的赤坂先生正在创造不朽的神话", "1438"],
  ["玄关之战", "1439"],
  ["德国骨科", "1440"],
  ["男m", "1441"],
  ["多P", "1442"],
  ["乱伦长篇", "1443"],
  ["重口/猎奇", "1444"],
  ["人兽交", "1445"],
  ["马あぐり", "1446"],
  ["舞蹈", "1447"],
  ["灵异/惊悚", "1448"],
  ["绝望", "1449"],
  ["震撼", "1450"],
  ["话题作", "1451"],
  ["富二代", "1452"],
  ["村崎ユカリ", "1453"],
  ["霸凌", "1454"],
  ["凌辱", "1455"],
  ["颜艺", "1456"],
  ["三国系列", "1457"],
  ["斗智", "1458"],
  ["原作：四叶 夕卜 漫画：小川 亮", "1459"],
  ["贤者汉化", "1460"],
  ["欧皇", "1461"],
  ["武侠仙侠", "1462"],
  ["橘调", "1463"],
  ["惊悚/恐怖", "1464"],
  ["欧式宫廷", "1465"],
  ["美漫", "1466"],
  ["正能量", "1467"],
  ["雀斑", "1468"],
  ["搞笑/生活", "1469"],
  ["三角恋", "1470"],
  ["现言甜宠", "1471"],
  ["穿越/转生", "1472"],
  ["双男主", "1473"],
  ["宅向", "1474"],
  ["台湾原创作品", "1475"],
  ["奇幻仙侠", "1476"],
  ["异界", "1477"],
  ["战神", "1478"],
  ["原创", "1479"],
  ["豪门总裁", "1480"],
  ["古言萌宝", "1481"],
  ["阿衰", "1482"],
  ["现言萌宝", "1483"],
  ["中世纪", "1484"],
  ["扶她", "1485"],
  ["双性", "1486"],
  ["忠犬攻", "1487"],
  ["美人受", "1488"],
  ["美强惨", "1489"],
  ["多cp", "1490"],
  ["宫斗宅斗", "1491"],
  ["章节混乱待整理", "1492"],
  ["栏目", "1493"],
  ["幻想言情", "1494"],
  ["游戏体育", "1495"],
  ["少年热血 幽默爆笑", "1496"],
  ["生化", "1497"],
  ["机战", "1498"],
  ["删减版", "1499"],
  ["体型差", "1500"],
  ["迪化", "1501"],
  ["超级英雄", "1502"],
  ["温柔男主", "1529"],
  ["菁英女主", "1530"],
  ["자연", "1531"],
  ["蓝泽さつき", "1609"],
  ["偶像 / 模特儿", "1610"],
  ["哔咔团长推荐", "1611"],
  ["日下あき", "1612"],
  ["撒糖", "1614"],
  ["社团", "1615"],
  ["圣女", "1616"],
  ["舰娘", "1618"],
  ["彩色", "1619"],
  ["双女主", "1620"],
  ["台漫", "1621"],
  ["长筒袜", "1622"],
  ["アズマミドリ", "1623"],
  ["兽人", "1624"],
  ["魔女", "1628"],
  ["学生会长", "1629"],
  ["女中学生(JC)", "1696"],
  ["学姐", "1697"],
  ["音乐/舞蹈", "1699"],
  ["故事漫画", "1700"],
  ["あのねノネ", "1708"],
  ["警察", "1714"],
  ["警长职场", "1715"],
  ["赤羽にな", "3160"],
  ["我为邪帝_第499话_邪神姐妹与降临■世界", "3164"],
  ["爱情喜剧", "3167"],
  ["无敌流", "3168"],
  ["陈岚", "3169"],
  ["妄想系", "3170"],
  ["轻熟女", "3171"],
  ["杉町のこ", "3182"],
  ["魔法师", "3186"],
  ["怀旧", "3189"],
  ["崩坏：星穹铁道", "3190"],
  ["畅销", "3191"],
  ["失忆", "3192"],
  ["白川蚁ん", "3193"],
  ["异世", "3194"],
  ["邪恶", "3196"],
  ["文月マロ", "3197"],
  ["原神: 基尼奇", "3205"],
  ["限制级", "3208"],
  ["魔王", "3209"],
  ["宫廷东方", "3210"],
  ["男频", "3212"],
  ["男女", "3222"],
  ["欧美", "3498"],
  ["超能力", "3499"],
  ["洛丽塔", "3500"],
  ["橘里橘气", "3501"],
  ["大人系", "3502"],
  ["探案", "3503"],
  ["强强", "3504"],
  ["克苏鲁", "3505"],
  ["办公室", "3508"],
  ["反差形象", "3509"],
  ["地下恋情", "3510"],
  ["眼镜受", "3511"],
  ["regions.日本", "3512"],
  ["上班族", "3513"],
  ["乱搭原创", "3514"],
  ["无码", "3515"],
  ["长发攻", "3517"],
  ["笔头Penpoint", "3518"],
  ["执著男", "3520"],
  ["西方背景", "3521"],
  ["王族", "3522"],
  ["贵族", "3523"],
  ["身分差", "3524"],
  ["温柔男", "3525"],
  ["能力男", "3526"],
  ["能力女", "3527"],
  ["高冷女", "3528"],
  ["创伤女", "3529"],
  ["计谋女", "3530"],
  ["黑皮男主", "3531"],
  ["肤色差", "3532"],
  ["执著", "3533"],
  ["男小学生(DS)", "3534"],
  ["催泪", "3535"],
  ["女大学生(DK)", "3536"],
  ["男大学生(DD)", "3537"],
  ["士兵 / 战士 / 佣兵", "3538"],
  ["中二", "3539"],
  ["魔王 / 勇者", "3540"],
  ["妹妹系", "3541"],
  ["图集", "3542"],
  ["艾尔登法环", "3543"],
  ["机翻", "3544"],
  ["身份差", "3545"],
  ["姐弟恋", "3546"],
  ["甜漫", "3547"],
  ["忠犬", "3548"],
  ["渣男前夫", "3549"],
  ["引导型恋人", "3550"],
  ["深情男主", "3551"],
  ["心机男主", "3552"],
  ["鬼神", "3553"],
  ["美食家", "3554"],
  ["初恋", "3555"],
  ["原神: 夜兰", "3556"],
  ["原神:凝光", "3557"],
  ["原神:八重神子", "3558"],
  ["原神:申鹤", "3559"],
  ["短发", "3560"],
  ["原神:胡桃", "3561"],
  ["原神:七七", "3562"],
  ["原神:烟绯", "3563"],
  ["原神:珊瑚宫心海", "3564"],
  ["原神:钟离", "3565"],
  ["原神:甘雨", "3566"],
  ["原神:神里绫华", "3567"],
  ["原神:魈", "3568"],
  ["原神:枫原万叶", "3569"],
  ["原神:宵宫", "3570"],
  ["女仆装", "3571"],
  ["腹黑大狗攻", "3572"],
  ["纯情攻", "3573"],
  ["绝伦攻", "3574"],
  ["疯批攻", "3575"],
  ["美男攻", "3576"],
  ["多攻一受", "3577"],
  ["能力受", "3578"],
  ["伤痕受", "3579"],
  ["历史/时代", "3580"],
  ["破镜重圆", "3581"],
  ["奇幻科幻", "3582"],
  ["非人存在", "3583"],
  ["睡奸", "3584"],
  ["绅士", "3585"],
  ["勇者", "3586"],
  ["求生", "3587"],
  ["朋友＞恋人", "3588"],
  ["行动", "3589"],
  ["龙骑士", "3590"],
  ["成长向", "3591"],
  ["性格反差", "3592"],
  ["超自然", "3593"],
  ["谜团", "3594"],
  ["种田", "3595"],
  ["搞笑喜剧", "3596"],
  ["后宫·宫廷", "3597"],
  ["周一连载", "3598"],
  ["只在BOMTOON", "3599"],
  ["吴老师", "3600"],
  ["强攻", "3601"],
  ["冷血攻", "3602"],
  ["冰山攻", "3603"],
  ["财阀攻", "3604"],
  ["平凡受", "3605"],
  ["纯真受", "3606"],
  ["羞涩受", "3607"],
  ["端庄受", "3608"],
  ["异世界料理", "3609"],
  ["食物", "3610"],
  ["料理", "3611"],
  ["世界观", "3612"],
  ["剑与魔法", "3613"],
  ["轻小说改编", "3614"],
  ["恐怖·惊悚", "3616"],
  ["转生穿越", "3617"],
  ["欧洲宫廷", "3618"],
  ["诅咒", "3619"],
  ["先婚后爱", "3620"],
  ["成长立志", "3621"],
  ["狡猾男主", "3622"],
  ["直球男主", "3623"],
  ["女警", "3624"],
  ["心理", "3625"],
  ["都市奇幻", "3626"],
  ["反派主角", "3627"],
  ["心动", "3628"],
  ["日本漫画", "3629"],
  ["欢乐", "3630"],
  ["轻改", "3631"],
  ["豪门男主", "3632"],
  ["转学生报到", "3633"],
  ["周五连载", "3634"],
  ["甲乙关系", "3635"],
  ["误会/误解", "3636"],
  ["菁英攻", "3637"],
  ["技巧高超攻", "3638"],
  ["叛逆受", "3639"],
  ["穷受", "3640"],
  ["强受", "3641"],
  ["年下受", "3642"],
  ["周三连载", "3643"],
  ["学长学弟", "3644"],
  ["穷攻", "3645"],
  ["温柔攻", "3646"],
  ["温柔受", "3647"]
];

const GW_TAG_IDS = (() => {
  const m = {};
  for (let i = 0; i < GW_TAGS.length; i++) m[GW_TAGS[i][0]] = GW_TAGS[i][1];
  return m;
})();

const GW_AES_KEY = "9S8$vJnU2ANeSRoF";

class Guomanwang extends ComicSource {
  name = "国漫网";
  key = "guomanwang";
  version = "2.2.0";
  minAppVersion = "1.6.0";
  url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/guomanwang.js";

  settings = {
    domains: {
      title: "选择域名",
      type: "select",
      options: [
        { value: "https://www.guomanwang.com", text: "https://www.guomanwang.com (主站)" },
        { value: "https://www.manwang.com", text: "https://www.manwang.com (备用/镜像)" }
      ],
      default: "https://www.guomanwang.com"
    }
  };

  get baseUrl() {
    return this.loadSetting("domains") || "https://www.guomanwang.com";
  }

  get headers() {
    return {
      "User-Agent": GW_UA,
      "Referer": this.baseUrl + "/",
      "Accept": GW_ACCEPT,
      "Accept-Language": "zh-CN,zh;q=0.9"
    };
  }

  get imageHeaders() {
    return {
      "User-Agent": GW_UA,
      "Referer": this.baseUrl + "/"
    };
  }

  // ================= 基础工具 =================

  _fixUrl(u) {
    if (!u) return "";
    u = String(u).trim().replace(/^&quot;|&quot;$/g, "");
    if (u.indexOf("//") === 0) return "https:" + u;
    if (u.indexOf("http") === 0) return u;
    if (u.indexOf("/") === 0) return this.baseUrl + u;
    return this.baseUrl + "/" + u;
  }

  _text(el) {
    if (!el) return "";
    try {
      return String(el.text || "").trim();
    } catch (e) {
      return "";
    }
  }

  _attr(el, name) {
    if (!el || !el.attributes) return "";
    const v = el.attributes[name];
    return v === undefined || v === null ? "" : String(v);
  }

  _coverOf(el) {
    if (!el) return "";
    const img = el.querySelector("img");
    if (img) {
      let u = this._attr(img, "data-original") || this._attr(img, "data-src") || this._attr(img, "src");
      if (u) return this._fixUrl(u);
    }
    const thumb = el.querySelector("a.stui-vodlist__thumb") || el.querySelector("a");
    if (thumb) {
      let u = this._attr(thumb, "data-original") || this._attr(thumb, "data-src");
      if (u) return this._fixUrl(u);
      let style = this._attr(thumb, "style").replace(/&quot;/g, '"');
      const m = style.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/);
      if (m) return this._fixUrl(m[1]);
    }
    return "";
  }

  _parseItem(el) {
    const a =
      el.querySelector("a.stui-vodlist__thumb") ||
      el.querySelector("h4 a") ||
      el.querySelector("a");
    if (!a) return null;
    const href = this._attr(a, "href");
    const m = href.match(/\/(\d+)\/?(?:[?#].*)?$/);
    if (!m) return null;
    const id = m[1];
    const h4a = el.querySelector("h4 a");
    let title = this._text(h4a) || this._attr(h4a, "title") || this._attr(a, "title");
    title = String(title).trim();
    if (!title) return null;
    const latest = this._text(el.querySelector("span.pic-text"));
    const cover = this._coverOf(el);
    return new Comic({
      id: id,
      title: title,
      subTitle: latest,
      cover: cover,
      tags: [],
      description: latest
    });
  }

  _parseList(doc) {
    const out = [];
    const seen = {};
    const items = doc.querySelectorAll(".stui-vodlist__item");
    for (let i = 0; i < items.length; i++) {
      const c = this._parseItem(items[i]);
      if (c && !seen[c.id]) {
        seen[c.id] = true;
        out.push(c);
      }
    }
    return out;
  }

  _maxPage(doc) {
    let max = 1;
    const links = doc.querySelectorAll(".stui-page a");
    for (let i = 0; i < links.length; i++) {
      const href = this._attr(links[i], "href");
      let m = href.match(/\/page\/(\d+)/);
      if (!m && href.indexOf("/search/") === 0) m = href.match(/\/(\d+)\/?$/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n > max) max = n;
      }
    }
    return max;
  }

  _listRequest(url) {
    return Network.get(url, this.headers);
  }

  _pageUrl(path, page) {
    let url = this.baseUrl + path;
    if (page && page > 1) url += "/page/" + page;
    return url;
  }

  // ================= 发现页 =================

  explore = [
    {
      title: "国漫网",
      type: "multiPartPage",
      load: async () => {
        const res = await Network.get(this.baseUrl + "/", this.headers);
        if (res.status !== 200) throw `加载失败: ${res.status}`;
        const doc = new HtmlDocument(res.body);

        const parts = [];
        const blocks = doc.querySelectorAll(".stui-pannel");
        for (let i = 0; i < blocks.length; i++) {
          const block = blocks[i];
          const items = block.querySelectorAll(".stui-vodlist__item");
          if (!items.length) continue;

          const title = this._text(block.querySelector(".stui-pannel__head h3.title")) ||
            this._text(block.querySelector("h3.title"));
          if (!title) continue;

          let viewMore;
          const more = block.querySelector(".stui-pannel__head a.pull-right");
          if (more) {
            const href = this._attr(more, "href");
            const cm = href.match(/\/category\/list\/(\d+)/);
            const tm = href.match(/\/category\/tags\/(\d+)/);
            if (cm) {
              viewMore = { page: "category", attributes: { category: title, param: "c:" + cm[1] } };
            } else if (tm) {
              viewMore = { page: "category", attributes: { category: title, param: "t:" + tm[1] } };
            }
          }

          const comics = [];
          for (let j = 0; j < items.length; j++) {
            const c = this._parseItem(items[j]);
            if (c) comics.push(c);
          }
          if (!comics.length) continue;

          const part = { title: title, comics: comics };
          if (viewMore) part.viewMore = viewMore;
          parts.push(part);
        }

        if (!parts.length) {
          const comics = this._parseList(doc);
          if (comics.length) parts.push({ title: "最新漫画", comics: comics });
        }
        if (!parts.length) throw "首页解析失败：未找到漫画列表";
        return parts;
      }
    }
  ];

  // ================= 搜索 =================

  search = {
    load: async (keyword, options, page) => {
      const kw = encodeURIComponent(String(keyword || "").trim());
      if (!kw) return { comics: [], maxPage: 1 };

      // 站点分页链接写的是 /search/<kw>/<n>，实测要带 .html 才能命中；
      // 两种形式都试一遍，仍失败时给出站点返回的提示。
      const urls = [];
      if (page && page > 1) {
        urls.push(`${this.baseUrl}/search/${kw}/${page}.html`);
        urls.push(`${this.baseUrl}/search/${kw}/${page}`);
      } else {
        urls.push(`${this.baseUrl}/search?key=${kw}`);
        urls.push(`${this.baseUrl}/search/${kw}`);
      }

      let res;
      let body = "";
      for (let i = 0; i < urls.length; i++) {
        res = await Network.get(urls[i], this.headers);
        body = String(res.body || "");
        const trimmed = body.replace(/^\s+/, "");
        if (res.status === 200 && trimmed.indexOf("{") !== 0) break;
      }

      if (!res || res.status !== 200) throw `搜索失败: ${res ? res.status : "网络错误"}`;
      const trimmed = body.replace(/^\s+/, "");
      if (trimmed.indexOf("{") === 0) {
        let msg = "搜索繁忙";
        try {
          const j = JSON.parse(trimmed);
          if (j && j.msg) msg = j.msg;
        } catch (e) {}
        throw `站点搜索接口暂时不可用（${msg}），请稍后再试，或从分类页按标签查找`;
      }

      const doc = new HtmlDocument(body);
      return { comics: this._parseList(doc), maxPage: this._maxPage(doc) };
    }
  };

  // ================= 详情 / 阅读 =================

  comic = {
    loadInfo: async (id) => {
      const res = await Network.get(`${this.baseUrl}/${id}`, this.headers);
      if (res.status !== 200) throw `详情加载失败: ${res.status}`;
      const doc = new HtmlDocument(res.body);

      let title = this._text(doc.querySelector(".stui-content__detail h3.title")) ||
        this._text(doc.querySelector("h3.title")) ||
        this._text(doc.querySelector(".stui-content__thumb a.pic")) ||
        String(id);

      const cover = this._coverOf(doc.querySelector(".stui-content__thumb") || doc);

      let author = "";
      let year = "";
      const allP = doc.querySelectorAll(".stui-content__detail p");
      for (let i = 0; i < allP.length; i++) {
        const t = this._text(allP[i]);
        if (!author && t.indexOf("作者") >= 0) {
          const v = t.slice(t.indexOf("作者") + 2).replace(/^[:：]\s*/, "").trim();
          if (v) author = v;
        }
        if (!year) {
          const ym = t.match(/年份[:：]\s*(\d{4})/);
          if (ym) year = ym[1];
        }
      }

      let description = this._text(
        doc.querySelector(".stui-content__desc") ||
        doc.querySelector(".stui-content__detail .desc") ||
        doc.querySelector(".desc")
      );
      description = description
        .replace(/^简介[:：]\s*/, "")
        .replace(/\s*详细\s*>?\s*$/, "")
        .trim();

      const tagNames = [];
      const tagLinks = doc.querySelectorAll(".stui-content__detail p.data a");
      for (let i = 0; i < tagLinks.length; i++) {
        const href = this._attr(tagLinks[i], "href");
        if (href.indexOf("/category/tags/") < 0) continue;
        const n = this._text(tagLinks[i]);
        if (n && tagNames.indexOf(n) < 0) tagNames.push(n);
      }

      const chapters = {};
      const links = doc.querySelectorAll("ul.stui-content__playlist a");
      for (let i = 0; i < links.length; i++) {
        const href = this._attr(links[i], "href");
        const m = href.match(/\/(\d+)\.html/);
        if (!m) continue;
        const ctitle = this._text(links[i]);
        if (!ctitle) continue;
        chapters["ep_" + m[1]] = ctitle;
      }
      if (!Object.keys(chapters).length) throw "详情页未找到章节列表";

      const tags = { 类型: tagNames };
      if (author) tags["作者"] = [author];
      if (year) tags["年份"] = [year];

      return new ComicDetails({
        title: title,
        cover: cover,
        description: description,
        tags: tags,
        chapters: chapters,
        // 详情页分享/“复制链接”使用该地址
        url: `${this.baseUrl}/${id}`
      });
    },

    loadEp: async (comicId, epId) => {
      const cid = String(epId).replace(/^ep_/, "");
      const url = `${this.baseUrl}/${comicId}/${cid}.html`;
      const res = await Network.get(url, this.headers);
      if (res.status !== 200) throw `章节加载失败: ${res.status}`;

      const body = String(res.body || "");
      const m = body.match(/params\s*=\s*['"]([^'"]+)['"]/);
      if (!m) throw "章节页未找到图片数据（可能该章需在网页端观看）";

      let data;
      try {
        data = this._decryptParams(m[1]);
      } catch (e) {
        throw "章节图片解密失败: " + e;
      }
      if (!data || !data.images || !data.images.length) {
        throw "本章没有可用图片";
      }

      const images = [];
      for (let i = 0; i < data.images.length; i++) {
        const u = this._fixUrl(data.images[i]);
        if (u) images.push(u);
      }
      if (!images.length) throw "本章没有可用图片";
      return { images: images };
    },

    onImageLoad: (imageKey) => ({
      url: imageKey,
      headers: {
        "User-Agent": GW_UA,
        "Referer": this.baseUrl + "/"
      }
    }),

    onThumbnailLoad: (imageKey) => ({
      url: imageKey,
      headers: {
        "User-Agent": GW_UA,
        "Referer": this.baseUrl + "/"
      }
    }),

    onClickTag: (namespace, tag) => {
      const id = GW_TAG_IDS[tag];
      if (id) {
        return {
          page: "category",
          attributes: {
            category: tag,
            param: "t:" + id
          }
        };
      }
      return null;
    },

    // ========== 链接解析 ==========
    // 支持详情页 /<id>、/<id>/、/<id>/<章节>.html，以及带 ?query 的分享链接。
    // domains 里的域名会用于 App 的“粘贴链接/外部链接打开”识别。
    link: {
      domains: [
        "www.guomanwang.com",
        "guomanwang.com",
        "www.manwang.com",
        "manwang.com"
      ],
      linkToId: (url) => {
        const s = String(url || "");
        const m = s.match(/^https?:\/\/[^\/]+\/(\d+)(?:\/\d+\.html)?\/?(?:[?#].*)?$/);
        return m ? m[1] : null;
      }
    },

    // 在搜索框输入纯数字漫画 ID 时，App 会提示可直接打开本源的该漫画
    idMatch: "^\\d+$"
  };

  _decryptParams(b64) {
    const raw = Convert.decodeBase64(String(b64).replace(/\s+/g, ""));
    const bytes = new Uint8Array(raw);
    if (bytes.length <= 16) return null;
    const iv = bytes.slice(0, 16).buffer;
    const cipher = bytes.slice(16).buffer;
    const key = Convert.encodeUtf8(GW_AES_KEY);
    const dec = Convert.decryptAesCbc(cipher, key, iv);
    let str = Convert.decodeUtf8(dec);
    str = str.replace(/\u0000+$/g, "");
    const start = str.indexOf("{");
    const end = str.lastIndexOf("}");
    if (start >= 0 && end > start) str = str.slice(start, end + 1);
    return JSON.parse(str);
  }

  // ================= 分类页 =================
  //
  // Venera 的分类页只有“一层 parts”，没有真正的嵌套分组。
  // 因此这里做成两级导航：
  //   一级（本页）：只显示分类（全部/国产/日本/韩国/欧美）；
  //   二级（点进分类后的页面）：显示“标签”“进度”两个筛选，下面才是漫画列表。
  // 这样不会再把 800 多个标签堆在一级页上。

  category = {
    title: "国漫网",
    enableRankingPage: false,
    parts: [
      {
        name: "按分类",
        type: "fixed",
        categories: [
          { label: "全部", target: { page: "category", attributes: { category: "全部", param: "a" } } },
          { label: "国产漫画", target: { page: "category", attributes: { category: "国产漫画", param: "c:1" } } },
          { label: "日本漫画", target: { page: "category", attributes: { category: "日本漫画", param: "c:2" } } },
          { label: "韩国漫画", target: { page: "category", attributes: { category: "韩国漫画", param: "c:3" } } },
          { label: "欧美漫画", target: { page: "category", attributes: { category: "欧美漫画", param: "c:4" } } }
        ]
      }
    ]
  };

  categoryComics = {
    // 二级页：标签（全部 827 个，用下拉选择）+ 进度
    optionLoader: async (category, param) => {
      const tagOptions = ["0-全部"];
      for (let i = 0; i < GW_TAGS.length; i++) {
        tagOptions.push(GW_TAGS[i][1] + "-" + GW_TAGS[i][0]);
      }
      return [
        { label: "标签", options: tagOptions },
        { label: "进度", options: ["0-全部", "1-连载", "2-完结"] }
      ];
    },

    load: async (category, param, options, page) => {
      const parts = String(param || "a").split(":");
      const kind = parts[0] || "a";
      const val = parts[1] || "";

      let region = 0;
      let baseTag = "";
      let baseProgress = 0;
      if (kind === "c") region = parseInt(val, 10) || 0;
      else if (kind === "t") baseTag = val;
      else if (kind === "f") baseProgress = parseInt(val, 10) || 0;

      const opts = options || [];
      // 详情页点标签会直接带 param=t:<id> 进来；二级页下拉选择优先
      const tag = opts[0] && opts[0] !== "0" ? String(opts[0]) : baseTag;
      const progress = opts[1] && opts[1] !== "0" ? parseInt(opts[1], 10) || 0 : baseProgress;

      let path;
      if (tag) {
        path = "/category/tags/" + tag;
        if (region) path += "/list/" + region;
      } else {
        path = region ? "/category/list/" + region : "/category";
      }
      if (progress) path += "/finish/" + progress;

      const url = this._pageUrl(path, page);
      const res = await Network.get(url, this.headers);
      if (res.status !== 200) throw `分类加载失败: ${res.status}`;
      const doc = new HtmlDocument(res.body);
      const comics = this._parseList(doc);
      return { comics: comics, maxPage: this._maxPage(doc) };
    }
  };
}