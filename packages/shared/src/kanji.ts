/**
 * ふりがな（D-058 ②）。見る子供の学年で、まだ習っていない漢字があるかを決める。
 *
 * 学年別漢字配当表：文部科学省「小学校学習指導要領（平成29年告示）」国語 別表（2020年4月から。1026字）。
 * 1年生から6年生の順。
 */
export const KANJI_BY_GRADE: readonly string[] = [
  "一右雨円王音下火花貝学気九休玉金空月犬見五口校左三山子四糸字耳七車手十出女小上森人水正生青夕石赤千川先早草足村大男竹中虫町天田土二日入年白八百文木本名目立力林六",
  "引羽雲園遠何科夏家歌画回会海絵外角楽活間丸岩顔汽記帰弓牛魚京強教近兄形計元言原戸古午後語工公広交光考行高黄合谷国黒今才細作算止市矢姉思紙寺自時室社弱首秋週春書少場色食心新親図数西声星晴切雪船線前組走多太体台地池知茶昼長鳥朝直通弟店点電刀冬当東答頭同道読内南肉馬売買麦半番父風分聞米歩母方北毎妹万明鳴毛門夜野友用曜来里理話",
  "悪安暗医委意育員院飲運泳駅央横屋温化荷界開階寒感漢館岸起期客究急級宮球去橋業曲局銀区苦具君係軽血決研県庫湖向幸港号根祭皿仕死使始指歯詩次事持式実写者主守取酒受州拾終習集住重宿所暑助昭消商章勝乗植申身神真深進世整昔全相送想息速族他打対待代第題炭短談着注柱丁帳調追定庭笛鉄転都度投豆島湯登等動童農波配倍箱畑発反坂板皮悲美鼻筆氷表秒病品負部服福物平返勉放味命面問役薬由油有遊予羊洋葉陽様落流旅両緑礼列練路和",
  "愛案以衣位茨印英栄媛塩岡億加果貨課芽賀改械害街各覚潟完官管関観願岐希季旗器機議求泣給挙漁共協鏡競極熊訓軍郡群径景芸欠結建健験固功好香候康佐差菜最埼材崎昨札刷察参産散残氏司試児治滋辞鹿失借種周祝順初松笑唱焼照城縄臣信井成省清静席積折節説浅戦選然争倉巣束側続卒孫帯隊達単置仲沖兆低底的典伝徒努灯働特徳栃奈梨熱念敗梅博阪飯飛必票標不夫付府阜富副兵別辺変便包法望牧末満未民無約勇要養浴利陸良料量輪類令冷例連老労録",
  "圧囲移因永営衛易益液演応往桜可仮価河過快解格確額刊幹慣眼紀基寄規喜技義逆久旧救居許境均禁句型経潔件険検限現減故個護効厚耕航鉱構興講告混査再災妻採際在財罪殺雑酸賛士支史志枝師資飼示似識質舎謝授修述術準序招証象賞条状常情織職制性政勢精製税責績接設絶祖素総造像増則測属率損貸態団断築貯張停提程適統堂銅導得毒独任燃能破犯判版比肥非費備評貧布婦武復複仏粉編弁保墓報豊防貿暴脈務夢迷綿輸余容略留領歴",
  "胃異遺域宇映延沿恩我灰拡革閣割株干巻看簡危机揮貴疑吸供胸郷勤筋系敬警劇激穴券絹権憲源厳己呼誤后孝皇紅降鋼刻穀骨困砂座済裁策冊蚕至私姿視詞誌磁射捨尺若樹収宗就衆従縦縮熟純処署諸除承将傷障蒸針仁垂推寸盛聖誠舌宣専泉洗染銭善奏窓創装層操蔵臓存尊退宅担探誕段暖値宙忠著庁頂腸潮賃痛敵展討党糖届難乳認納脳派拝背肺俳班晩否批秘俵腹奮並陛閉片補暮宝訪亡忘棒枚幕密盟模訳郵優預幼欲翌乱卵覧裏律臨朗論",
];

const GRADE_OF = new Map<string, number>();
KANJI_BY_GRADE.forEach((chars, i) => {
  for (const ch of chars) GRADE_OF.set(ch, i + 1);
});

/** 漢字の学年（1〜6）。表にない漢字は 7（中学校から） */
export function kanjiGrade(ch: string): number {
  return GRADE_OF.get(ch) ?? 7;
}

const HAN = /\p{sc=Han}/u;

export function hasKanji(text: string): boolean {
  return HAN.test(text);
}

/**
 * 学年（0 は小学校に入る前、1〜6 は小学生、7 は中学生）。
 * 生まれた月だけで求める（4月から次の3月までに生まれた子が同じ学年。4月1日生まれの例外は扱わない）。
 * 学年は4月に上がる。
 */
export function schoolGrade(birthMonth: string, today: Date): number {
  const [y, m] = birthMonth.split("-").map(Number);
  const entryYear = m >= 4 ? y + 7 : y + 6;
  // 日本時間で考える
  const jst = new Date(today.getTime() + 9 * 60 * 60 * 1000);
  const schoolYear = jst.getUTCMonth() + 1 >= 4 ? jst.getUTCFullYear() : jst.getUTCFullYear() - 1;
  return Math.min(7, Math.max(0, schoolYear - entryYear + 1));
}

/**
 * その学年の子供に、読みを出すかどうか。
 * いまの学年で習う漢字は、まだ習っていないものとして扱う（1年のうちに少しずつ習うため）。
 */
export function needsReading(text: string, grade: number): boolean {
  for (const ch of text) {
    if (HAN.test(ch) && kanjiGrade(ch) >= grade) return true;
  }
  return false;
}

/** 読みに使える文字（ひらがな・カタカナ・長音・数字・英字・空白といくつかの記号） */
const READING = /^[\p{sc=Hiragana}\p{sc=Katakana}ー・ 　0-9０-９a-zA-Zａ-ｚＡ-Ｚ!！?？、。,.\-ー〜~]+$/u;

export const LISTING_NAME_READING_MAX = 80;

export function isValidReading(reading: string): boolean {
  return READING.test(reading) && !hasKanji(reading);
}

/** よみがなの問題（D-063）。名前に漢字があるときだけ要る */
export type NameReadingProblem = "required" | "invalid";

/**
 * 名前とよみがなを確かめる。問題がなければ、残すよみがな（漢字がなければ空）を返す。
 * 画面（書いている途中に知らせる）と API（断る）の両方で使う
 */
export function checkNameReading(name: string, reading: string | undefined): { reading: string } | { problem: NameReadingProblem } {
  if (!hasKanji(name)) return { reading: "" };
  const r = reading?.trim() ?? "";
  if (r === "") return { problem: "required" };
  if (!isValidReading(r)) return { problem: "invalid" };
  return { reading: r };
}

export const NAME_READING_CHILD_MESSAGE: Record<NameReadingProblem, string> = {
  required: "かんじを つかったら、よみがなも いれてね",
  invalid: "よみがなは ひらがなか カタカナで いれてね",
};

export const NAME_READING_PARENT_MESSAGE: Record<NameReadingProblem, string> = {
  required: "名前に漢字を使うときは、よみがなも入れてください",
  invalid: "よみがなは、ひらがなかカタカナで入れてください",
};
