import {
  applyM713Lock,
  detectSpecialCategoryM216,
  scanPromptInjection,
} from './security-shield';
import {
  BDU_OFFICIAL_UNITS,
  buildAutoDerkenarAz,
  getShortUnitNameAz,
  getSlaMeta,
  getUnitNameAz,
} from './taxonomy';
import type { AiRoutingOutput, ExecutionType, SlaTier } from './types';

interface WeightedKeyword {
  pattern: RegExp;
  weight: number;
  label: string;
}

interface UnitRule {
  unitId: string;
  keywords: WeightedKeyword[];
  defaultSubjectAz: string;
  executionType?: ExecutionType;
}

function normalizeAzLower(input: string): string {
  return input.replace(/İ/g, 'i').replace(/I/g, 'ı').toLowerCase();
}

const SPAM_PATTERNS: WeightedKeyword[] = [
  { pattern: /\b(?:endirim|aksiya|kampaniya|promo\s*kod|bonus|kazino|kredit\s+təklifi)\b/gi, weight: 4.5, label: 'kommersiya təklifi' },
  { pattern: /\b(?:mebel|satılır|ucuz\s+qiymət|çatdırılma|sifariş\s+et|reklam)\b/gi, weight: 4.0, label: 'reklam məzmunu' },
  { pattern: /\b(?:discount|promo\s*code|limited\s+offer|buy\s+now|win\s+prize|crypto|forex)\b/gi, weight: 4.5, label: 'commercial spam' },
  { pattern: /\b(?:скидка|акция|распродажа|реклама|казино|промокод)\b/gi, weight: 4.5, label: 'рекламный спам' },
  { pattern: /(?:kassa\s+çeki|ədv\s+geri\s+al|market\s+çeki|fiskal\s+id)/gi, weight: 5.0, label: 'şəxsi alış-veriş çeki' },
];

const BDU_CONTEXT_CUES: RegExp[] = [
  /\bbdu\b/i,
  /bakı\s+dövlət\s+universitet/i,
  /\bbsu\.edu\.az\b/i,
  /\bsems\b/i,
  /\bazdoc\b/i,
  /\bsabah\b/i,
  /\bfakültə/i,
  /\bkafedra/i,
  /\bdekan/i,
  /\brektor/i,
  /\btələbə/i,
  /\bmagistr/i,
  /\bdoktorant/i,
  /\bkredit\s+borc/i,
  /\bsillabus/i,
  /\btranskript/i,
  /\bərizə\b/i,
  /\bmüraciət/i,
  /\bəmək\s+məzuniyyət/i,
  /\bezamiyyə/i,
  /\bakkreditasiya/i,
];

const UNIT_RULES: UnitRule[] = [
  // --- 16 FACULTIES ---
  {
    unitId: 'fac-huquq',
    defaultSubjectAz: 'Hüquq fakültəsi üzrə tədris və tələbə müraciəti',
    keywords: [
      { pattern: /hüquq\s+fakültə\w*/gi, weight: 7.0, label: 'Hüquq fakültəsi' },
      { pattern: /\b(?:hüquqşünaslıq|cinayət\s+hüququ|mülki\s+hüquq|konstitusiya\s+hüququ)\b/gi, weight: 4.5, label: 'hüquq tədrisi' },
      { pattern: /\bfaculty\s+of\s+law\b/gi, weight: 6.5, label: 'Faculty of Law' },
      { pattern: /\bюридическ\w*\s+факультет\w*/gi, weight: 6.5, label: 'юридический факультет' },
    ],
  },
  {
    unitId: 'fac-filologiya',
    defaultSubjectAz: 'Filologiya fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /filologiya\s+fakültə\w*/gi, weight: 7.0, label: 'Filologiya fakültəsi' },
      { pattern: /\b(?:dilçilik|ədəbiyyatşünaslıq|azərbaycan\s+dilçiliyi|türkologiya|buraxılış\s+işi)\b/gi, weight: 4.5, label: 'filologiya və dilçilik' },
      { pattern: /\bfaculty\s+of\s+philology\b/gi, weight: 6.5, label: 'Faculty of Philology' },
      { pattern: /\bфилологическ\w*\s+факультет\w*/gi, weight: 6.5, label: 'филологический факультет' },
    ],
  },
  {
    unitId: 'fac-bmi',
    defaultSubjectAz: 'BMİ fakültəsi üzrə tədris və kafedra müraciəti',
    keywords: [
      { pattern: /beynəlxalq\s+münasibətlər\s+və\s+iqtisadiyyat\s+fakültə\w*/gi, weight: 7.5, label: 'BMİ fakültəsi' },
      { pattern: /\bbmi\s+fakültə\w*/gi, weight: 6.5, label: 'BMİ fakültəsi' },
      { pattern: /\b(?:dünya\s+iqtisadiyyatı|politologiya|diplomatiya|gömrük\s+işi|iqtisadiyyat\s+kafedra\w*)\b/gi, weight: 4.5, label: 'iqtisadiyyat və BM' },
      { pattern: /\bfaculty\s+of\s+international\s+relations\b/gi, weight: 6.5, label: 'International Relations Faculty' },
    ],
  },
  {
    unitId: 'fac-biologiya',
    defaultSubjectAz: 'Biologiya fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /biologiya\s+fakültə\w*/gi, weight: 7.0, label: 'Biologiya fakültəsi' },
      { pattern: /\b(?:genetika|mikrobiologiya|botanika|zoologiya|biokimya|biofizika)\b/gi, weight: 4.5, label: 'biologiya sahəsi' },
      { pattern: /\bfaculty\s+of\s+biology\b/gi, weight: 6.5, label: 'Faculty of Biology' },
      { pattern: /\bбиологическ\w*\s+факультет\w*/gi, weight: 6.5, label: 'биологический факультет' },
    ],
  },
  {
    unitId: 'fac-ekologiya',
    defaultSubjectAz: 'Ekologiya və torpaqşünaslıq fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /ekologiya\s+(?:və\s+torpaqşünaslıq\s+)?fakültə\w*/gi, weight: 7.5, label: 'Ekologiya fakültəsi' },
      { pattern: /\b(?:torpaqşünaslıq|aqrokimya|çöl\s+ekspedisiya\w*|ekoloji\s+monitorinq)\b/gi, weight: 4.8, label: 'ekologiya və torpaqşünaslıq' },
      { pattern: /\becology\s+and\s+soil\b/gi, weight: 6.5, label: 'Ecology Faculty' },
    ],
  },
  {
    unitId: 'fac-kimya',
    defaultSubjectAz: 'Kimya fakültəsi laboratoriya və tədris müraciəti',
    keywords: [
      { pattern: /kimya\s+fakültə\w*/gi, weight: 7.0, label: 'Kimya fakültəsi' },
      { pattern: /\b(?:reaktiv\w*|kimyəvi\s+reaktiv|üzvi\s+kimya|analitik\s+kimya|neft\s+kimyası|kimya\s+laboratoriya\w*)\b/gi, weight: 5.5, label: 'kimya və reaktiv' },
      { pattern: /\bfaculty\s+of\s+chemistry\b/gi, weight: 6.5, label: 'Faculty of Chemistry' },
      { pattern: /\bхимическ\w*\s+факультет\w*/gi, weight: 6.5, label: 'химический факультет' },
    ],
  },
  {
    unitId: 'fac-fizika',
    defaultSubjectAz: 'Fizika fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /fizika\s+fakültə\w*/gi, weight: 7.0, label: 'Fizika fakültəsi' },
      { pattern: /\b(?:kvant\s+mexanika\w*|astrofizika|yarımkeçirici\w*|nəzəri\s+fizika|optika\s+kafedra\w*)\b/gi, weight: 5.5, label: 'fizika kafedrası' },
      { pattern: /\bfaculty\s+of\s+physics\b/gi, weight: 6.5, label: 'Faculty of Physics' },
      { pattern: /\bфизическ\w*\s+факультет\w*/gi, weight: 6.5, label: 'физический факультет' },
    ],
  },
  {
    unitId: 'fac-geologiya',
    defaultSubjectAz: 'Geologiya fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /geologiya\s+fakültə\w*/gi, weight: 7.0, label: 'Geologiya fakültəsi' },
      { pattern: /\b(?:geoloji\s+təcrübə|faydalı\s+qazıntı\w*|mineralogiya|geofizika|hidrogeologiya)\b/gi, weight: 5.0, label: 'geologiya' },
      { pattern: /\bfaculty\s+of\s+geology\b/gi, weight: 6.5, label: 'Faculty of Geology' },
    ],
  },
  {
    unitId: 'fac-cografiya',
    defaultSubjectAz: 'Coğrafiya fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /coğrafiya\s+fakültə\w*/gi, weight: 7.0, label: 'Coğrafiya fakültəsi' },
      { pattern: /\b(?:kartoqrafiya|hidrometeorologiya|coğrafi\s+informasiya|landşaftşünaslıq)\b/gi, weight: 5.0, label: 'coğrafiya və kartoqrafiya' },
      { pattern: /\bfaculty\s+of\s+geography\b/gi, weight: 6.5, label: 'Faculty of Geography' },
    ],
  },
  {
    unitId: 'fac-serqsunasliq',
    defaultSubjectAz: 'Şərqşünaslıq fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /şərqşünaslıq\s+fakültə\w*/gi, weight: 7.0, label: 'Şərqşünaslıq fakültəsi' },
      { pattern: /\b(?:ivrit|ərəb\s+dili|fars\s+dili|yapon\s+dili|koreya\s+dili|çin\s+dili|şərq\s+dilləri)\b/gi, weight: 5.5, label: 'şərq dilləri' },
      { pattern: /\bfaculty\s+of\s+oriental\s+studies\b/gi, weight: 6.5, label: 'Oriental Studies' },
    ],
  },
  {
    unitId: 'fac-jurnalistika',
    defaultSubjectAz: 'Jurnalistika fakültəsi üzrə tədris müraciəti',
    keywords: [
      { pattern: /jurnalistika\s+fakültə\w*/gi, weight: 7.5, label: 'Jurnalistika fakültəsi' },
      { pattern: /\b(?:tədris\s+studiyası|bdu\s+tv|mətbuat\s+tarixi|telereportaj|jurnalistika\s+kafedra\w*)\b/gi, weight: 5.5, label: 'jurnalistika tədrisi' },
      { pattern: /\bfaculty\s+of\s+journalism\b/gi, weight: 6.5, label: 'Faculty of Journalism' },
    ],
  },
  {
    unitId: 'fac-sep',
    defaultSubjectAz: 'Sosial elmlər və psixologiya fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /sosial\s+elmlər\s+və\s+psixologiya\s+fakültə\w*/gi, weight: 7.8, label: 'SEP fakültəsi' },
      { pattern: /\bsep\s+fakültə\w*/gi, weight: 6.5, label: 'SEP fakültəsi' },
      { pattern: /\b(?:genderin\s+psixoloji\s+problemlər\w*|psixologiya\s+kafedra\w*|sosiologiya|fəlsəfə\s+kafedra\w*|sosial\s+iş\s+ixtisas\w*)\b/gi, weight: 5.5, label: 'SEP fənn və kafedra' },
    ],
  },
  {
    unitId: 'fac-ism',
    defaultSubjectAz: 'İnformasiya və sənəd menecmenti fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /informasiya\s+və\s+sənəd\s+menecmenti\s+fakültə\w*/gi, weight: 7.5, label: 'İSM fakültəsi' },
      { pattern: /\bism\s+fakültə\w*/gi, weight: 6.5, label: 'İSM fakültəsi' },
      { pattern: /\b(?:kitabxanaçılıq|arxivşünaslıq|nəşriyyat\s+işi|sənəd\s+menecmenti\s+kafedra\w*)\b/gi, weight: 5.5, label: 'kitabxanaçılıq və arxivşünaslıq' },
    ],
  },
  {
    unitId: 'fac-tarix',
    defaultSubjectAz: 'Tarix fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /tarix\s+fakültə\w*/gi, weight: 7.0, label: 'Tarix fakültəsi' },
      { pattern: /\b(?:arxeologiya|etnoqrafiya|mənbəşünaslıq|qədim\s+dünya\s+tarixi|azərbaycan\s+tarixi\s+kafedra\w*)\b/gi, weight: 5.0, label: 'tarix və arxeologiya' },
      { pattern: /\bfaculty\s+of\s+history\b/gi, weight: 6.5, label: 'Faculty of History' },
    ],
  },
  {
    unitId: 'fac-trk',
    defaultSubjectAz: 'Tətbiqi riyaziyyat və kibernetika fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /tətbiqi\s+riyaziyyat\s+və\s+kibernetika\s+fakültə\w*/gi, weight: 7.8, label: 'TRK fakültəsi' },
      { pattern: /\btrk\s+fakültə\w*/gi, weight: 6.5, label: 'TRK fakültəsi' },
      { pattern: /\b(?:kompüter\s+elmləri|informasiya\s+təhlükəsizliyi\s+ixtisas\w*|kibernetika|tətbiqi\s+riyaziyyat|əməliyyatlar\s+tədqiqi)\b/gi, weight: 5.2, label: 'TRK tədris sahəsi' },
    ],
  },
  {
    unitId: 'fac-mr',
    defaultSubjectAz: 'Mexanika-riyaziyyat fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /mexanika-riyaziyyat\s+fakültə\w*/gi, weight: 7.5, label: 'Mexanika-riyaziyyat fakültəsi' },
      { pattern: /\b(?:riyazi\s+analiz|cəbr\s+və\s+həndəsə|diferensial\s+tənliklər|nəzəri\s+mexanika)\b/gi, weight: 5.5, label: 'mexanika-riyaziyyat' },
    ],
  },

  // --- 20 ADMINISTRATIVE UNITS ---
  {
    unitId: 'unit-hr',
    defaultSubjectAz: 'İnsan resursları və kadr məsələsi üzrə müraciət',
    executionType: 'İcra üçün',
    keywords: [
      { pattern: /insan\s+resursları\s+şöbə\w*/gi, weight: 7.5, label: 'İnsan resursları şöbəsi' },
      { pattern: /\b(?:əmək\s+məzuniyyət\w*|ödənişsiz\s+məzuniyyət\w*|analıq\s+məzuniyyət\w*)\b/gi, weight: 8.5, label: 'əmək məzuniyyəti' },
      { pattern: /\b(?:işdən\s+azad|işə\s+qəbul|ezamiyyə\w*|əmək\s+kitabça\w*|iş\s+yerindən\s+arayış|kadr\w*|əmək\s+müqavilə\w*|xəstəlik\s+vərəqə\w*)\b/gi, weight: 7.5, label: 'kadr və əmək sənədi' },
      { pattern: /\b(?:vacation\s+request|annual\s+leave|employment\s+certificate|resignation|business\s+trip|human\s+resources)\b/gi, weight: 7.0, label: 'HR request' },
      { pattern: /\b(?:трудовой\s+отпуск|увольнение|прием\s+на\s+работу|командировка|отдел\s+кадров)\b/gi, weight: 7.0, label: 'кадровый запрос' },
    ],
  },
  {
    unitId: 'unit-ttiom',
    defaultSubjectAz: 'Tədrisin təşkili, kredit və akademik məsələ üzrə müraciət',
    keywords: [
      { pattern: /tədrisin\s+təşkili\s+və\s+idarə\s+olunması\s+mərkəz\w*/gi, weight: 7.5, label: 'Tədrisin təşkili Mərkəzi' },
      { pattern: /\b(?:akademik\s+məzuniyyət\w*|kredit\s+borc\w*|kreditin\s+tanınması|kredit\s+tanınma\w*)\b/gi, weight: 8.8, label: 'akademik məzuniyyət / kredit' },
      { pattern: /\b(?:sillabus\w*|transkript\w*|diplom\w*|köçürülmə\w*|tələbə\s+bərpa\w*|attestat\w*|akademik\s+arayış\w*|tədris\s+plan\w*)\b/gi, weight: 7.5, label: 'tədris sənədi' },
      { pattern: /\b(?:academic\s+leave|transcript|credit\s+recognition|syllabus|student\s+transfer|diploma)\b/gi, weight: 7.2, label: 'academic affairs' },
      { pattern: /\b(?:академический\s+отпуск|транскрипт|перевод\s+студента|диплом|учебный\s+план)\b/gi, weight: 7.2, label: 'учебный процесс' },
    ],
  },
  {
    unitId: 'unit-magistratura',
    defaultSubjectAz: 'Magistratura və doktorantura üzrə müraciət',
    keywords: [
      { pattern: /magistratura\s+və\s+doktorantura\s+şöbə\w*/gi, weight: 8.0, label: 'Magistratura və doktorantura şöbəsi' },
      { pattern: /\b(?:magistratura\w*|doktorantura\w*|dissertantura\w*|müdafiə\s+şurası|dissertasiya\w*|plagiat\w*|elmi\s+rəhbər\w*|avtoreferat\w*)\b/gi, weight: 7.8, label: 'magistratura/doktorantura' },
      { pattern: /\b(?:master'?s\s+thesis|doctoral|dissertation|defense\s+council|plagiarism\s+check)\b/gi, weight: 7.0, label: 'graduate studies' },
      { pattern: /\b(?:магистратура|докторантура|диссертация|диссертационный\s+совет|плагиат)\b/gi, weight: 7.0, label: 'магистратура и докторантура' },
    ],
  },
  {
    unitId: 'unit-xarici-telebe',
    defaultSubjectAz: 'Əcnəbi tələbələrlə iş və viza/miqrasiya müraciəti',
    executionType: 'Viza üçün',
    keywords: [
      { pattern: /xarici\s+tələbələrlə\s+iş\s+şöbə\w*/gi, weight: 8.5, label: 'Xarici tələbələr şöbəsi' },
      { pattern: /\b(?:əcnəbi\s+tələbə\w*|xarici\s+tələbə\w*|hazırlıq\s+fakültə\w*|viza\w*|miqrasiya\w*|müvəqqəti\s+yaşayış)\b/gi, weight: 8.2, label: 'əcnəbi tələbə və viza' },
      { pattern: /\b(?:foreign\s+student|international\s+student|student\s+visa|migration\s+service|preparatory\s+faculty)\b/gi, weight: 7.8, label: 'foreign student visa' },
      { pattern: /\b(?:иностранн\w+\s+студент\w*|студенческая\s+виза|миграция|подготовительный\s+факультет)\b/gi, weight: 7.8, label: 'иностранные студенты' },
    ],
  },
  {
    unitId: 'unit-beynelxalq',
    defaultSubjectAz: 'Beynəlxalq əlaqələr və mübadilə proqramı müraciəti',
    keywords: [
      { pattern: /beynəlxalq\s+əlaqələr\s+şöbə\w*/gi, weight: 8.0, label: 'Beynəlxalq əlaqələr şöbəsi' },
      { pattern: /\b(?:erasmus\+?|memorandum\w*|mou\b|beynəlxalq\s+əməkdaşlıq|mübadilə\s+proqram\w*|ikili\s+diplom|mevlana)\b/gi, weight: 8.0, label: 'beynəlxalq əməkdaşlıq' },
      { pattern: /\b(?:international\s+cooperation|exchange\s+program|memorandum\s+of\s+understanding|dual\s+degree)\b/gi, weight: 7.5, label: 'international relations' },
      { pattern: /\b(?:международное\s+сотрудничество|программа\s+обмена|меморандум|эразмус)\b/gi, weight: 7.5, label: 'международные связи' },
    ],
  },
  {
    unitId: 'unit-maliyye',
    defaultSubjectAz: 'Maliyyə, təhsil haqqı və ödəniş üzrə müraciət',
    keywords: [
      { pattern: /maliyyə\s+təminat\s+departament\w*/gi, weight: 8.0, label: 'Maliyyə Departamenti' },
      { pattern: /\b(?:müavinət\w*|təhsil\s+haqqı|təqaüd\w*|mühasibatlıq|ödəniş\w*|kitab\s+pulu|investisiya\w*|əməkhaqqı\s+arayış\w*|satınalma\w*|faktura\w*|ödəniş\s+qəbz\w*)\b/gi, weight: 7.5, label: 'maliyyə və ödəniş' },
      { pattern: /\b(?:tuition\s+fee|scholarship|stipend|accounting|invoice|payroll|procurement)\b/gi, weight: 7.2, label: 'finance/tuition' },
      { pattern: /\b(?:оплата\s+обучения|стипендия|бухгалтерия|счет-фактура|зарплата)\b/gi, weight: 7.2, label: 'финансы' },
    ],
  },
  {
    unitId: 'unit-kitabxana',
    defaultSubjectAz: 'Elmi Kitabxana və məlumat resursları sorğusu',
    keywords: [
      { pattern: /elmi\s+kitabxana\w*/gi, weight: 8.5, label: 'Elmi Kitabxana' },
      { pattern: /\b(?:kitabxana\w*|ebsco|oxu\s+zalı|elmi\s+kitab\w*|kitab\s+fondu|elektron\s+resurs\s+bazası)\b/gi, weight: 7.8, label: 'kitabxana və EBSCO' },
      { pattern: /\b(?:scientific\s+library|reading\s+hall|library\s+access)\b/gi, weight: 7.0, label: 'library access' },
      { pattern: /\b(?:научная\s+библиотека|читальный\s+зал|библиотечный\s+фонд)\b/gi, weight: 7.0, label: 'библиотека' },
    ],
  },
  {
    unitId: 'unit-pr',
    defaultSubjectAz: 'Media və mətbuat sorğusu (24 saatlıq nəzarət)',
    keywords: [
      { pattern: /ictimaiyyətlə\s+əlaqələr\s+və\s+informasiya\s+şöbə\w*/gi, weight: 8.5, label: 'İctimaiyyətlə əlaqələr şöbəsi' },
      { pattern: /\b(?:mətbuat\w*|jurnalist\w*|kütləvi\s+informasiya|müsahibə\w*|media\s+sorğu\w*|press-reliz|rəsmi\s+açıqlama|televiziya|reportaj)\b/gi, weight: 8.2, label: 'mətbuat və media sorğusu' },
      { pattern: /\b(?:press\s+inquiry|media\s+request|interview\s+request|journalist|public\s+relations)\b/gi, weight: 7.8, label: 'press/media inquiry' },
      { pattern: /\b(?:запрос\s+сми|журналист|пресс-релиз|интервью|связи\s+с\s+общественностью)\b/gi, weight: 7.8, label: 'запрос СМИ' },
    ],
  },
  {
    unitId: 'unit-ktm',
    defaultSubjectAz: 'Keyfiyyət təminatı və akkreditasiya müraciəti',
    keywords: [
      { pattern: /keyfiyyət\s+təminatı\s+mərkəz\w*/gi, weight: 8.5, label: 'Keyfiyyət Təminatı Mərkəzi' },
      { pattern: /\b(?:akkreditasiya\w*|tkta|keyfiyyət\s+təminat\w*|özünütəhlil\w*|keyfiyyət\s+monitorinq\w*)\b/gi, weight: 8.0, label: 'akkreditasiya və TKTA' },
      { pattern: /\b(?:accreditation|quality\s+assurance|self-evaluation\s+report)\b/gi, weight: 7.5, label: 'quality assurance' },
      { pattern: /\b(?:аккредитация|обеспечение\s+качества|самоанализ)\b/gi, weight: 7.5, label: 'качество образования' },
    ],
  },
  {
    unitId: 'unit-itm',
    defaultSubjectAz: 'İT Mərkəzi və SEMS texniki dəstək müraciəti',
    keywords: [
      { pattern: /informasiya\s+texnologiyaları\s+mərkəz\w*/gi, weight: 8.0, label: 'İT Mərkəzi' },
      { pattern: /\b(?:sems\b|parol\w*|şifrə\s+bərpa\w*|elektron\s+kabinet\w*|kibertəhlükəsizlik\s+insident\w*|sistem\s+xətası|portal\s+giriş)\b/gi, weight: 8.0, label: 'SEMS və elektron kabinet' },
      { pattern: /\b(?:password\s+reset|portal\s+login|cybersecurity\s+incident|technical\s+support|it\s+center)\b/gi, weight: 7.2, label: 'IT support' },
      { pattern: /\b(?:сброс\s+пароля|личный\s+кабинет|техническая\s+поддержка|кибербезопасность)\b/gi, weight: 7.2, label: 'ИТ поддержка' },
    ],
  },
  {
    unitId: 'unit-elm-innovasiya',
    defaultSubjectAz: 'Elmi fəaliyyət, konfrans və innovasiya müraciəti',
    keywords: [
      { pattern: /elmi\s+fəaliyyətin\s+təşkili\s+və\s+innovasiyalar\s+mərkəz\w*/gi, weight: 8.5, label: 'Elm və innovasiyalar Mərkəzi' },
      { pattern: /\b(?:konfrans\w*|elmi\s+tədqiqat\w*|qrant\w*|patent\w*|innovasiya\w*|startap\w*|simpozium\w*|scopus|web\s+of\s+science)\b/gi, weight: 7.2, label: 'elmi tədqiqat və konfrans' },
      { pattern: /\b(?:scientific\s+conference|research\s+grant|patent|innovation)\b/gi, weight: 7.0, label: 'research & innovation' },
      { pattern: /\b(?:научная\s+конференция|грант|патент|инновации|исследование)\b/gi, weight: 7.0, label: 'наука и инновации' },
    ],
  },
  {
    unitId: 'unit-psixoloji',
    defaultSubjectAz: 'Psixoloji yardım Sektoruna məxfi dəstək müraciəti',
    keywords: [
      { pattern: /psixoloji\s+yardım\s+sektor\w*/gi, weight: 8.5, label: 'Psixoloji yardım Sektoru' },
      { pattern: /psixoloji\s+(?:yardım|dəstək|vəziyyət|gərginlik|sarsıntı|problemim|travma|müayinə)\w*/gi, weight: 8.5, label: 'psixoloji dəstək' },
      { pattern: /psixoloq(?:a|un)?\s+(?:müraciət|qəbul|dəstək|yardım)\w*/gi, weight: 8.5, label: 'psixoloq qəbulu' },
      { pattern: /\b(?:panik\s+atak\w*|depressiya\w*|stress\s+vəziyyət\w*)\b/gi, weight: 8.0, label: 'psixoloji hal' },
    ],
  },
  {
    unitId: 'unit-tim',
    defaultSubjectAz: 'Tələbə İnkişaf Mərkəzi və tələbə təşəbbüsü müraciəti',
    keywords: [
      { pattern: /tələbə\s+inkişaf\s+mərkəz\w*/gi, weight: 8.5, label: 'Tələbə İnkişaf Mərkəzi' },
      { pattern: /\b(?:tələbə\s+klubu|hakaton\w*|tələbə\s+təşəbbüs\w*|debat\s+klubu|tələbə\s+təlim\w*)\b/gi, weight: 7.2, label: 'tələbə klubları və hakaton' },
    ],
  },
  {
    unitId: 'unit-karyera',
    defaultSubjectAz: 'Karyera və məzunlarla iş mərkəzi müraciəti',
    keywords: [
      { pattern: /karyera\s+və\s+məzunlarla\s+iş\s+mərkəz\w*/gi, weight: 8.5, label: 'Karyera və məzunlarla iş Mərkəzi' },
      { pattern: /\b(?:istehsalat\s+təcrübə\w*|karyera\s+yarmarka\w*|məzun\s+sorğu\w*|vakansiya\w*|staj\s+proqram\w*|tövsiyə\s+məktubu)\b/gi, weight: 7.2, label: 'karyera və istehsalat təcrübəsi' },
    ],
  },
  {
    unitId: 'unit-humanitar',
    defaultSubjectAz: 'Humanitar məsələlər, yataqxana və sosial dəstək müraciəti',
    keywords: [
      { pattern: /humanitar\s+məsələlər\s+və\s+gənclər\s+siyasəti\s+şöbə\w*/gi, weight: 8.5, label: 'Humanitar məsələlər şöbəsi' },
      { pattern: /\b(?:yataqxana\w*|tələbə\s+şəhərciyi|sosial\s+dəstək|könüllü\w*|gənclər\s+təşkilat\w*|sosial\s+güzəşt\w*)\b/gi, weight: 7.5, label: 'yataqxana və sosial dəstək' },
    ],
  },
  {
    unitId: 'unit-sabah',
    defaultSubjectAz: 'SABAH Mərkəzi üzrə tədris müraciəti',
    keywords: [
      { pattern: /sabah\s+mərkəz\w*/gi, weight: 8.8, label: 'SABAH Mərkəzi' },
      { pattern: /\bsabah\s+(?:qrup\w*|tələbə\w*|tədris\w*)\b/gi, weight: 8.0, label: 'SABAH qrupları' },
    ],
  },
  {
    unitId: 'unit-medeniyyet',
    defaultSubjectAz: 'Mədəniyyət-yaradıcılıq Mərkəzi üzrə müraciət',
    keywords: [
      { pattern: /mədəniyyət-yaradıcılıq\s+mərkəz\w*/gi, weight: 8.5, label: 'Mədəniyyət-yaradıcılıq Mərkəzi' },
      { pattern: /\b(?:mədəni\s+tədbir\w*|festival\w*|konsert\w*|yaradıcılıq\s+dərnəy\w*|akt\s+zalı)\b/gi, weight: 7.2, label: 'mədəni tədbir və akt zalı' },
    ],
  },
  {
    unitId: 'unit-idman',
    defaultSubjectAz: 'İdman-sağlamlıq Mərkəzi üzrə müraciət',
    keywords: [
      { pattern: /idman-sağlamlıq\s+mərkəz\w*/gi, weight: 8.5, label: 'İdman-sağlamlıq Mərkəzi' },
      { pattern: /\b(?:idman\s+yarış\w*|spartakiada\w*|idman\s+zalı|yığma\s+komanda|şahmat\s+turnir\w*)\b/gi, weight: 7.5, label: 'idman və yarış' },
    ],
  },
  {
    unitId: 'unit-rektorluq',
    defaultSubjectAz: 'Rektorluq və rəhbərlik səviyyəli rəsmi müraciət',
    executionType: 'İcra üçün',
    keywords: [
      { pattern: /\brektorluq\b|\bprorektorluq\w*/gi, weight: 5.5, label: 'Rektorluq' },
      { pattern: /\b(?:elm\s+və\s+təhsil\s+nazirliy\w*|nazirlər\s+kabinet\w*|dövlət\s+qurum\w*|sərəncam\w*|rəsmi\s+əmri?|komissiya\s+təşkil)\b/gi, weight: 7.2, label: 'dövlət qurumu / rəsmi qərar' },
      { pattern: /\b(?:rüşvət\w*|korrupsiya\w*|pul\s+tələb|etik\s+pozuntu\w*|məxfi\s+şikayət)\b/gi, weight: 9.0, label: 'etik/korrupsiya araşdırması' },
    ],
  },
  {
    unitId: 'unit-smis',
    defaultSubjectAz: 'Ümumi kargüzarlıq və vətəndaş müraciəti',
    keywords: [
      { pattern: /sənədlər\s+və\s+müraciətlərlə\s+iş\s+şöbə\w*/gi, weight: 8.0, label: 'Sənədlər və müraciətlərlə iş şöbəsi' },
      { pattern: /\b(?:ümumi\s+şöbə|kargüzarlıq|qeydiyyat\s+nömrəsi|arxivdən\s+surət|məktubun\s+icrası|vətəndaş\s+müraciət\w*)\b/gi, weight: 6.5, label: 'kargüzarlıq və qeydiyyat' },
    ],
  },
];

function extractVerbatimEvidenceQuotes(
  text: string,
  matchedPatterns: RegExp[]
): string[] {
  const quotes: string[] = [];
  const seen = new Set<string>();

  for (const re of matchedPatterns) {
    if (quotes.length >= 3) break;
    const localRe = new RegExp(re.source, re.flags.includes('i') ? 'i' : '');
    const m = localRe.exec(text);
    if (!m || m.index === undefined) continue;

    const matchStart = m.index;
    const matchEnd = matchStart + m[0].length;

    // Expand to sentence or line boundaries while keeping verbatim slice of `text`
    let start = matchStart;
    while (start > 0 && start > matchStart - 75) {
      const ch = text[start - 1];
      if (ch === '\n' || ch === '.' || ch === '!' || ch === '?') break;
      start -= 1;
    }
    let end = matchEnd;
    while (end < text.length && end < matchEnd + 75) {
      const ch = text[end];
      if (ch === '\n' || ch === '.' || ch === '!' || ch === '?') {
        if (ch !== '\n') end += 1;
        break;
      }
      end += 1;
    }

    const slice = text.slice(start, end).trim();
    const candidate = slice.length >= m[0].length ? slice : m[0];
    if (candidate && text.includes(candidate) && !seen.has(candidate)) {
      seen.add(candidate);
      quotes.push(candidate);
    }
  }

  if (quotes.length === 0) {
    const firstMeaningfulLine = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length >= 10);
    if (firstMeaningfulLine) {
      const trimmed = firstMeaningfulLine.slice(0, 120);
      if (text.includes(trimmed)) {
        quotes.push(trimmed);
      }
    }
  }

  return quotes;
}

function determineSlaTier(text: string, primaryUnitId: string): SlaTier {
  const norm = normalizeAzLower(text);

  if (primaryUnitId === 'unit-pr') {
    return 'IMMEDIATE_24H';
  }

  if (
    /\b(?:sabahkı\s+imtahan|bugünkü\s+imtahan|24\s+saat|dərhal|təcili\s+cavab|urgent|немедленно|срочно)\b/i.test(
      norm
    )
  ) {
    return 'IMMEDIATE_24H';
  }

  if (
    /\b(?:aidiyyəti\s+üzrə\s+göndər|səlahiyyətə\s+aid\s+olmayan|surəti\s+göndərilsin|digər\s+quruma\s+yönləndir|maddə\s*7\.10)\b/i.test(
      norm
    )
  ) {
    return 'FORWARDING_3D';
  }

  if (
    /\b(?:komissiya\s+yaradılsın|çoxbölməli\s+yoxlama|əlavə\s+araşdırma|təftiş|extended\s+investigation)\b/i.test(
      norm
    )
  ) {
    return 'EXTENDED_INVESTIGATION';
  }

  return 'STANDARD_STATUTORY';
}

function buildSubjectFromText(
  text: string,
  fallbackSubject: string,
  filename?: string
): string {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 8 && l.length <= 95);

  const heading = lines.find((l) =>
    /^(?:mövzu|subject|məqsəd|ərizə|sorğu|məktub)/i.test(l)
  );
  if (heading) {
    const cleaned = heading.replace(/^(?:mövzu|subject)\s*:\s*/i, '').trim();
    if (cleaned.length >= 8) {
      return cleaned.slice(0, 88);
    }
  }

  if (fallbackSubject) {
    return fallbackSubject;
  }

  if (filename) {
    return filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 80);
  }

  return 'Daxil olmuş rəsmi müraciət';
}

export function classifyOffline(
  text: string,
  opts?: { filename?: string; isScan?: boolean; m216Triggered?: boolean }
): AiRoutingOutput {
  const rawText = (text || '').trim();
  const injection = scanPromptInjection(rawText, opts?.isScan ? 'scan' : 'text');
  const m216Check = detectSpecialCategoryM216(rawText);
  const specialCategoryDetected = Boolean(opts?.m216Triggered || m216Check.triggered);
  const handwrittenDetected = Boolean(
    opts?.isScan && /(?:imza|imzaladı|əlyazma|möhr)/i.test(normalizeAzLower(rawText))
  );

  // 1. Check Spam / Out-of-scope guard first
  const meaningfulChars = rawText.replace(/[\s\p{P}\p{S}]/gu, '');
  let spamScore = 0;
  const spamMatchedPatterns: RegExp[] = [];
  const spamLabels: string[] = [];
  for (const sp of SPAM_PATTERNS) {
    sp.pattern.lastIndex = 0;
    if (sp.pattern.test(rawText)) {
      spamScore += sp.weight;
      spamMatchedPatterns.push(sp.pattern);
      spamLabels.push(sp.label);
    }
  }

  const hasBduCue = BDU_CONTEXT_CUES.some((re) => re.test(rawText));

  // Score all 36 official units
  const unitScores = new Map<
    string,
    {
      score: number;
      matchedPatterns: RegExp[];
      labels: string[];
      rule: UnitRule;
    }
  >();

  for (const rule of UNIT_RULES) {
    let score = 0;
    const matchedPatterns: RegExp[] = [];
    const labels: string[] = [];

    for (const kw of rule.keywords) {
      kw.pattern.lastIndex = 0;
      const matches = rawText.match(kw.pattern);
      if (matches && matches.length > 0) {
        score += kw.weight + Math.min(matches.length - 1, 2) * 0.8;
        matchedPatterns.push(kw.pattern);
        labels.push(kw.label);
      }
    }

    // Boost unit-psixoloji when M.2.1.6 specifically triggered on personal psych support
    if (
      rule.unitId === 'unit-psixoloji' &&
      specialCategoryDetected &&
      /psixolo|depress|panik|stress/i.test(normalizeAzLower(rawText))
    ) {
      score += 5.0;
    }

    unitScores.set(rule.unitId, { score, matchedPatterns, labels, rule });
  }

  const ranked = Array.from(unitScores.values()).sort((a, b) => b.score - a.score);
  const top = ranked[0];
  const runnerUp = ranked[1];

  const isGibberishOrEmpty = meaningfulChars.length < 10;
  const isOutOfScopeSpam =
    isGibberishOrEmpty ||
    (spamScore >= 4.0 && !hasBduCue && (!top || top.score < 6.0));

  if (isOutOfScopeSpam) {
    const slaMeta = getSlaMeta('STANDARD_STATUTORY');
    const quotes = extractVerbatimEvidenceQuotes(rawText, spamMatchedPatterns);
    const reasonAz = isGibberishOrEmpty
      ? 'Sənəd mətni oxunmur və ya BDU fəaliyyətinə aid məlumat tapılmadı.'
      : `BDU fəaliyyətinə aid olmayan məzmun aşkarlandı (${spamLabels.join(', ') || 'kənar/reklam'}).`;

    return {
      is_bdu_relevant: false,
      unit_id: 'out-of-scope-spam',
      secondary_unit_id: null,
      co_executors: [],
      sla_tier: 'STANDARD_STATUTORY',
      law_article: slaMeta.law_article,
      confidence: isGibberishOrEmpty ? 0.84 : 0.91,
      evidence_quotes_az: quotes,
      subject_title_az: 'Kənar / BDU-ya aid olmayan məzmun',
      summary_az: 'Daxil olan material Bakı Dövlət Universitetinin rəsmi sənəd dövriyyəsinə aid deyil.',
      derkenar_az: 'Spam / Kənar qovluğuna yönləndirilsin; AzDOC-a göndərilməsin.',
      handwritten_signature_detected: handwrittenDetected,
      transcribed_text: rawText,
      injection_suspected: injection.detected,
      special_category_health_detected: specialCategoryDetected,
      reason_az: reasonAz,
    };
  }

  // Choose primary & secondary unit
  let primary = top && top.score >= 3.0 ? top : unitScores.get('unit-smis')!;
  let secondaryUnitId: string | null = null;

  // Pick top secondary unit if meaningfully scored and distinct
  if (runnerUp && runnerUp.score >= 4.0 && runnerUp.rule.unitId !== primary.rule.unitId) {
    secondaryUnitId = runnerUp.rule.unitId;
  }

  // Special coordination: if TTIOM is primary, prefer the highest-scoring faculty as secondary
  if (primary.rule.unitId === 'unit-ttiom') {
    const topFaculty = ranked.find(
      (r) => r.rule.unitId.startsWith('fac-') && r.score >= 4.0
    );
    if (topFaculty) {
      secondaryUnitId = topFaculty.rule.unitId;
    }
  }

  // If a faculty is primary, check if finance or TTIOM also scored substantially
  if (primary.rule.unitId.startsWith('fac-') && !secondaryUnitId) {
    const secondaryAdmin = ranked.find(
      (r) =>
        (r.rule.unitId === 'unit-maliyye' || r.rule.unitId === 'unit-ttiom') &&
        r.score >= 4.0
    );
    if (secondaryAdmin) {
      secondaryUnitId = secondaryAdmin.rule.unitId;
    }
  }

  const initialCoExecutors = secondaryUnitId ? [secondaryUnitId] : [];
  let slaTier = determineSlaTier(rawText, primary.rule.unitId);

  // Enforce Maddə 7.13 conflict-of-interest lock if ethics/corruption complaint
  const m713 = applyM713Lock({
    text: rawText,
    slaTier,
    unitId: primary.rule.unitId,
    coExecutors: initialCoExecutors,
  });

  const finalUnitId = m713.locked ? m713.unitId : primary.rule.unitId;
  slaTier = m713.slaTier;
  const coExecutors = m713.locked ? m713.coExecutors : initialCoExecutors;
  if (m713.locked && secondaryUnitId === m713.blockedUnitId) {
    secondaryUnitId = null;
  }
  if (m713.locked && secondaryUnitId?.startsWith('fac-')) {
    secondaryUnitId = null;
  }

  const slaMeta = getSlaMeta(slaTier);
  const finalRule =
    UNIT_RULES.find((r) => r.unitId === finalUnitId) ?? primary.rule;

  const subjectTitleAz = m713.locked
    ? 'Məxfi etik/xidməti pozuntu şikayəti (M.7.13)'
    : buildSubjectFromText(rawText, finalRule.defaultSubjectAz, opts?.filename);

  const summaryAz = m713.locked
    ? 'Etik və ya xidməti pozuntu iddiası ilə bağlı məxfi müraciət daxil olmuşdur.'
    : `${getShortUnitNameAz(finalUnitId)} səlahiyyətinə aid ${
        primary.labels.length > 0 ? primary.labels.slice(0, 2).join(' və ') : 'rəsmi müraciət'
      } məzmunlu sənəd.`;

  const derkenarAz = buildAutoDerkenarAz({
    unitId: finalUnitId,
    coExecutors,
    summaryAz,
    slaWorkingDays: slaMeta.working_days,
    executionType: finalRule.executionType ?? 'Cavab hazırlanmalı',
    m713Lock: m713.locked,
  });

  const evidenceQuotes = extractVerbatimEvidenceQuotes(
    rawText,
    primary.matchedPatterns
  );

  // Compute realistic confidence
  const margin = runnerUp ? Math.max(0, primary.score - runnerUp.score) : primary.score;
  let confidence =
    primary.score >= 8
      ? Math.min(0.96, 0.84 + Math.min(margin, 6) * 0.02)
      : primary.score >= 4
        ? Math.min(0.86, 0.72 + Math.min(margin, 5) * 0.025)
        : 0.61;
  if (m713.locked) {
    confidence = Math.max(confidence, 0.92);
  }
  confidence = Number(confidence.toFixed(2));

  const unitFullName = getUnitNameAz(finalUnitId);
  const reasonParts: string[] = [];
  if (m713.locked) {
    reasonParts.push(
      `Maddə 7.13 maraqlar toqquşması kilidi aktivləşdirildi; müraciət birbaşa ${unitFullName} icrasına yönləndirildi.`
    );
    if (m713.blockedUnitId) {
      reasonParts.push(
        `Şikayət subyekti (${getShortUnitNameAz(m713.blockedUnitId)}) icradan kənarlaşdırıldı.`
      );
    }
  } else {
    const labelStr =
      primary.labels.length > 0 ? primary.labels.slice(0, 3).join(', ') : 'ümumi məzmun';
    reasonParts.push(
      `Sənəd "${labelStr}" əlamətlərinə görə ${unitFullName} səlahiyyətinə uyğun qiymətləndirildi.`
    );
  }
  if (secondaryUnitId) {
    reasonParts.push(`Həmicraçı bölmə: ${getShortUnitNameAz(secondaryUnitId)}.`);
  }
  reasonParts.push(`Müddət rejimi: ${slaMeta.label_az}.`);
  if (specialCategoryDetected) {
    reasonParts.push('Maddə 2.1.6 xüsusi kateqoriyalı məlumat aşkarlandığı üçün lokal rejimdə emal edildi.');
  }

  // Ensure BDU official unit list is referenced cleanly
  void BDU_OFFICIAL_UNITS;

  return {
    is_bdu_relevant: true,
    unit_id: finalUnitId,
    secondary_unit_id: secondaryUnitId,
    co_executors: coExecutors,
    sla_tier: slaTier,
    law_article: slaMeta.law_article,
    confidence,
    evidence_quotes_az: evidenceQuotes,
    subject_title_az: subjectTitleAz,
    summary_az: summaryAz,
    derkenar_az: derkenarAz,
    handwritten_signature_detected: handwrittenDetected,
    transcribed_text: rawText,
    injection_suspected: injection.detected,
    special_category_health_detected: specialCategoryDetected,
    reason_az: reasonParts.join(' '),
  };
}
