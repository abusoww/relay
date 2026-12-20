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
import { matchStaffAndSubdepartments } from './staff-directory';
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
  { pattern: /(?<![\p{L}\p{N}_])(?:endirim|aksiya|kampaniya|promo\s*kod|bonus|kazino|kredit\s+təklifi)(?![\p{L}\p{N}_])/giu, weight: 4.5, label: 'kommersiya təklifi' },
  { pattern: /(?<![\p{L}\p{N}_])(?:mebel|satılır|ucuz\s+qiymət|çatdırılma|sifariş\s+et|reklam)(?![\p{L}\p{N}_])/giu, weight: 4.0, label: 'reklam məzmunu' },
  { pattern: /(?<![\p{L}\p{N}_])(?:discount|promo\s*code|limited\s+offer|buy\s+now|win\s+prize|crypto|forex)(?![\p{L}\p{N}_])/giu, weight: 4.5, label: 'commercial spam' },
  { pattern: /(?<![\p{L}\p{N}_])(?:скидка|акция|распродажа|реклама|казино|промокод)(?![\p{L}\p{N}_])/giu, weight: 4.5, label: 'рекламный спам' },
  { pattern: /(?:kassa\s+çeki|ədv\s+geri\s+al|market\s+çeki|fiskal\s+id)/giu, weight: 5.0, label: 'şəxsi alış-veriş çeki' },
];

const BDU_CONTEXT_CUES: RegExp[] = [
  /(?<![\p{L}\p{N}_])bdu(?![\p{L}\p{N}_])/iu,
  /bakı\s+dövlət\s+universitet/iu,
  /(?<![\p{L}\p{N}_])bsu\.edu\.az(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])sems(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])azdoc(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])sabah(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])fakültə/iu,
  /(?<![\p{L}\p{N}_])kafedra/iu,
  /(?<![\p{L}\p{N}_])dekan/iu,
  /(?<![\p{L}\p{N}_])rektor/iu,
  /(?<![\p{L}\p{N}_])tələbə/iu,
  /(?<![\p{L}\p{N}_])magistr/iu,
  /(?<![\p{L}\p{N}_])doktorant/iu,
  /(?<![\p{L}\p{N}_])kredit\s+borc/iu,
  /(?<![\p{L}\p{N}_])sillabus/iu,
  /(?<![\p{L}\p{N}_])transkript/iu,
  /(?<![\p{L}\p{N}_])ərizə(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])müraciət/iu,
  /(?<![\p{L}\p{N}_])əmək\s+məzuniyyət/iu,
  /(?<![\p{L}\p{N}_])ezamiyyə/iu,
  /(?<![\p{L}\p{N}_])akkreditasiya/iu,
];

const UNIT_RULES: UnitRule[] = [
  // --- 16 FACULTIES ---
  {
    unitId: 'fac-huquq',
    defaultSubjectAz: 'Hüquq fakültəsi üzrə tədris və tələbə müraciəti',
    keywords: [
      { pattern: /hüquq\s+fakültə[\p{L}\p{N}_]*/giu, weight: 7.0, label: 'Hüquq fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:hüquqşünaslıq|cinayət\s+hüququ|mülki\s+hüquq|konstitusiya\s+hüququ)(?![\p{L}\p{N}_])/giu, weight: 4.5, label: 'hüquq tədrisi' },
      { pattern: /(?<![\p{L}\p{N}_])faculty\s+of\s+law(?![\p{L}\p{N}_])/giu, weight: 6.5, label: 'Faculty of Law' },
      { pattern: /(?<![\p{L}\p{N}_])юридическ[\p{L}\p{N}_]*\s+факультет[\p{L}\p{N}_]*/giu, weight: 6.5, label: 'юридический факультет' },
    ],
  },
  {
    unitId: 'fac-filologiya',
    defaultSubjectAz: 'Filologiya fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /filologiya\s+fakültə[\p{L}\p{N}_]*/giu, weight: 7.0, label: 'Filologiya fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:dilçilik|ədəbiyyatşünaslıq|azərbaycan\s+dilçiliyi|türkologiya|buraxılış\s+işi)(?![\p{L}\p{N}_])/giu, weight: 4.5, label: 'filologiya və dilçilik' },
      { pattern: /(?<![\p{L}\p{N}_])faculty\s+of\s+philology(?![\p{L}\p{N}_])/giu, weight: 6.5, label: 'Faculty of Philology' },
      { pattern: /(?<![\p{L}\p{N}_])филологическ[\p{L}\p{N}_]*\s+факультет[\p{L}\p{N}_]*/giu, weight: 6.5, label: 'филологический факультет' },
    ],
  },
  {
    unitId: 'fac-bmi',
    defaultSubjectAz: 'BMİ fakültəsi üzrə tədris və kafedra müraciəti',
    keywords: [
      { pattern: /beynəlxalq\s+münasibətlər\s+və\s+iqtisadiyyat\s+fakültə[\p{L}\p{N}_]*/giu, weight: 7.5, label: 'BMİ fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])bmi\s+fakültə[\p{L}\p{N}_]*/giu, weight: 6.5, label: 'BMİ fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:dünya\s+iqtisadiyyatı|politologiya|diplomatiya|gömrük\s+işi|iqtisadiyyat\s+kafedra[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 4.5, label: 'iqtisadiyyat və BM' },
      { pattern: /(?<![\p{L}\p{N}_])faculty\s+of\s+international\s+relations(?![\p{L}\p{N}_])/giu, weight: 6.5, label: 'International Relations Faculty' },
    ],
  },
  {
    unitId: 'fac-biologiya',
    defaultSubjectAz: 'Biologiya fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /biologiya\s+fakültə[\p{L}\p{N}_]*/giu, weight: 7.0, label: 'Biologiya fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:genetika|mikrobiologiya|botanika|zoologiya|biokimya|biofizika)(?![\p{L}\p{N}_])/giu, weight: 4.5, label: 'biologiya sahəsi' },
      { pattern: /(?<![\p{L}\p{N}_])faculty\s+of\s+biology(?![\p{L}\p{N}_])/giu, weight: 6.5, label: 'Faculty of Biology' },
      { pattern: /(?<![\p{L}\p{N}_])биологическ[\p{L}\p{N}_]*\s+факультет[\p{L}\p{N}_]*/giu, weight: 6.5, label: 'биологический факультет' },
    ],
  },
  {
    unitId: 'fac-ekologiya',
    defaultSubjectAz: 'Ekologiya və torpaqşünaslıq fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /ekologiya\s+(?:və\s+torpaqşünaslıq\s+)?fakültə[\p{L}\p{N}_]*/giu, weight: 7.5, label: 'Ekologiya fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:torpaqşünaslıq|aqrokimya|çöl\s+ekspedisiya[\p{L}\p{N}_]*|ekoloji\s+monitorinq)(?![\p{L}\p{N}_])/giu, weight: 4.8, label: 'ekologiya və torpaqşünaslıq' },
      { pattern: /(?<![\p{L}\p{N}_])ecology\s+and\s+soil(?![\p{L}\p{N}_])/giu, weight: 6.5, label: 'Ecology Faculty' },
    ],
  },
  {
    unitId: 'fac-kimya',
    defaultSubjectAz: 'Kimya fakültəsi laboratoriya və tədris müraciəti',
    keywords: [
      { pattern: /kimya\s+fakültə[\p{L}\p{N}_]*/giu, weight: 7.0, label: 'Kimya fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:reaktiv[\p{L}\p{N}_]*|kimyəvi\s+reaktiv|üzvi\s+kimya|analitik\s+kimya|neft\s+kimyası|kimya\s+laboratoriya[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 5.5, label: 'kimya və reaktiv' },
      { pattern: /(?<![\p{L}\p{N}_])faculty\s+of\s+chemistry(?![\p{L}\p{N}_])/giu, weight: 6.5, label: 'Faculty of Chemistry' },
      { pattern: /(?<![\p{L}\p{N}_])химическ[\p{L}\p{N}_]*\s+факультет[\p{L}\p{N}_]*/giu, weight: 6.5, label: 'химический факультет' },
    ],
  },
  {
    unitId: 'fac-fizika',
    defaultSubjectAz: 'Fizika fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /fizika\s+fakültə[\p{L}\p{N}_]*/giu, weight: 7.0, label: 'Fizika fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:kvant\s+mexanika[\p{L}\p{N}_]*|astrofizika|yarımkeçirici[\p{L}\p{N}_]*|nəzəri\s+fizika|optika\s+kafedra[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 5.5, label: 'fizika kafedrası' },
      { pattern: /(?<![\p{L}\p{N}_])faculty\s+of\s+physics(?![\p{L}\p{N}_])/giu, weight: 6.5, label: 'Faculty of Physics' },
      { pattern: /(?<![\p{L}\p{N}_])физическ[\p{L}\p{N}_]*\s+факультет[\p{L}\p{N}_]*/giu, weight: 6.5, label: 'физический факультет' },
    ],
  },
  {
    unitId: 'fac-geologiya',
    defaultSubjectAz: 'Geologiya fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /geologiya\s+fakültə[\p{L}\p{N}_]*/giu, weight: 7.0, label: 'Geologiya fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:geoloji\s+təcrübə|faydalı\s+qazıntı[\p{L}\p{N}_]*|mineralogiya|geofizika|hidrogeologiya)(?![\p{L}\p{N}_])/giu, weight: 5.0, label: 'geologiya' },
      { pattern: /(?<![\p{L}\p{N}_])faculty\s+of\s+geology(?![\p{L}\p{N}_])/giu, weight: 6.5, label: 'Faculty of Geology' },
    ],
  },
  {
    unitId: 'fac-cografiya',
    defaultSubjectAz: 'Coğrafiya fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /coğrafiya\s+fakültə[\p{L}\p{N}_]*/giu, weight: 7.0, label: 'Coğrafiya fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:kartoqrafiya|hidrometeorologiya|coğrafi\s+informasiya|landşaftşünaslıq)(?![\p{L}\p{N}_])/giu, weight: 5.0, label: 'coğrafiya və kartoqrafiya' },
      { pattern: /(?<![\p{L}\p{N}_])faculty\s+of\s+geography(?![\p{L}\p{N}_])/giu, weight: 6.5, label: 'Faculty of Geography' },
    ],
  },
  {
    unitId: 'fac-serqsunasliq',
    defaultSubjectAz: 'Şərqşünaslıq fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /şərqşünaslıq\s+fakültə[\p{L}\p{N}_]*/giu, weight: 7.0, label: 'Şərqşünaslıq fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:ivrit|ərəb\s+dili|fars\s+dili|yapon\s+dili|koreya\s+dili|çin\s+dili|şərq\s+dilləri)(?![\p{L}\p{N}_])/giu, weight: 5.5, label: 'şərq dilləri' },
      { pattern: /(?<![\p{L}\p{N}_])faculty\s+of\s+oriental\s+studies(?![\p{L}\p{N}_])/giu, weight: 6.5, label: 'Oriental Studies' },
    ],
  },
  {
    unitId: 'fac-jurnalistika',
    defaultSubjectAz: 'Jurnalistika fakültəsi üzrə tədris müraciəti',
    keywords: [
      { pattern: /jurnalistika\s+fakültə[\p{L}\p{N}_]*/giu, weight: 7.5, label: 'Jurnalistika fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:tədris\s+studiyası|bdu\s+tv|mətbuat\s+tarixi|telereportaj|jurnalistika\s+kafedra[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 5.5, label: 'jurnalistika tədrisi' },
      { pattern: /(?<![\p{L}\p{N}_])faculty\s+of\s+journalism(?![\p{L}\p{N}_])/giu, weight: 6.5, label: 'Faculty of Journalism' },
    ],
  },
  {
    unitId: 'fac-sep',
    defaultSubjectAz: 'Sosial elmlər və psixologiya fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /sosial\s+elmlər\s+və\s+psixologiya\s+fakültə[\p{L}\p{N}_]*/giu, weight: 7.8, label: 'SEP fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])sep\s+fakültə[\p{L}\p{N}_]*/giu, weight: 6.5, label: 'SEP fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:genderin\s+psixoloji\s+problemlər[\p{L}\p{N}_]*|psixologiya\s+kafedra[\p{L}\p{N}_]*|sosiologiya|fəlsəfə\s+kafedra[\p{L}\p{N}_]*|sosial\s+iş\s+ixtisas[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 5.5, label: 'SEP fənn və kafedra' },
    ],
  },
  {
    unitId: 'fac-ism',
    defaultSubjectAz: 'İnformasiya və sənəd menecmenti fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /informasiya\s+və\s+sənəd\s+menecmenti\s+fakültə[\p{L}\p{N}_]*/giu, weight: 7.5, label: 'İSM fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])ism\s+fakültə[\p{L}\p{N}_]*/giu, weight: 6.5, label: 'İSM fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:kitabxanaçılıq|arxivşünaslıq|nəşriyyat\s+işi|sənəd\s+menecmenti\s+kafedra[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 5.5, label: 'kitabxanaçılıq və arxivşünaslıq' },
    ],
  },
  {
    unitId: 'fac-tarix',
    defaultSubjectAz: 'Tarix fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /tarix\s+fakültə[\p{L}\p{N}_]*/giu, weight: 7.0, label: 'Tarix fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:arxeologiya|etnoqrafiya|mənbəşünaslıq|qədim\s+dünya\s+tarixi|azərbaycan\s+tarixi\s+kafedra[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 5.0, label: 'tarix və arxeologiya' },
      { pattern: /(?<![\p{L}\p{N}_])faculty\s+of\s+history(?![\p{L}\p{N}_])/giu, weight: 6.5, label: 'Faculty of History' },
    ],
  },
  {
    unitId: 'fac-trk',
    defaultSubjectAz: 'Tətbiqi riyaziyyat və kibernetika fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /tətbiqi\s+riyaziyyat\s+və\s+kibernetika\s+fakültə[\p{L}\p{N}_]*/giu, weight: 7.8, label: 'TRK fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])trk\s+fakültə[\p{L}\p{N}_]*/giu, weight: 6.5, label: 'TRK fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:kompüter\s+elmləri|informasiya\s+təhlükəsizliyi\s+ixtisas[\p{L}\p{N}_]*|kibernetika|tətbiqi\s+riyaziyyat|əməliyyatlar\s+tədqiqi)(?![\p{L}\p{N}_])/giu, weight: 5.2, label: 'TRK tədris sahəsi' },
    ],
  },
  {
    unitId: 'fac-mr',
    defaultSubjectAz: 'Mexanika-riyaziyyat fakültəsi üzrə müraciət',
    keywords: [
      { pattern: /mexanika-riyaziyyat\s+fakültə[\p{L}\p{N}_]*/giu, weight: 7.5, label: 'Mexanika-riyaziyyat fakültəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:riyazi\s+analiz|cəbr\s+və\s+həndəsə|diferensial\s+tənliklər|nəzəri\s+mexanika)(?![\p{L}\p{N}_])/giu, weight: 5.5, label: 'mexanika-riyaziyyat' },
    ],
  },

  // --- 20 ADMINISTRATIVE UNITS ---
  {
    unitId: 'unit-hr',
    defaultSubjectAz: 'İnsan resursları və kadr məsələsi üzrə müraciət',
    executionType: 'İcra üçün',
    keywords: [
      { pattern: /insan\s+resursları\s+şöbə[\p{L}\p{N}_]*/giu, weight: 7.5, label: 'İnsan resursları şöbəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:əmək\s+məzuniyyət[\p{L}\p{N}_]*|ödənişsiz\s+məzuniyyət[\p{L}\p{N}_]*|analıq\s+məzuniyyət[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 8.5, label: 'əmək məzuniyyəti' },
      { pattern: /(?<![\p{L}\p{N}_])(?:işdən\s+azad|işə\s+qəbul|ezamiyyə[\p{L}\p{N}_]*|əmək\s+kitabça[\p{L}\p{N}_]*|iş\s+yerindən\s+arayış|kadr[\p{L}\p{N}_]*|əmək\s+müqavilə[\p{L}\p{N}_]*|xəstəlik\s+vərəqə[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 7.5, label: 'kadr və əmək sənədi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:vacation\s+request|annual\s+leave|employment\s+certificate|resignation|business\s+trip|human\s+resources)(?![\p{L}\p{N}_])/giu, weight: 7.0, label: 'HR request' },
      { pattern: /(?<![\p{L}\p{N}_])(?:трудовой\s+отпуск|увольнение|прием\s+на\s+работу|командировка|отдел\s+кадров)(?![\p{L}\p{N}_])/giu, weight: 7.0, label: 'кадровый запрос' },
    ],
  },
  {
    unitId: 'unit-ttiom',
    defaultSubjectAz: 'Tədrisin təşkili, kredit və akademik məsələ üzrə müraciət',
    keywords: [
      { pattern: /tədrisin\s+təşkili\s+və\s+idarə\s+olunması\s+mərkəz[\p{L}\p{N}_]*/giu, weight: 7.5, label: 'Tədrisin təşkili Mərkəzi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:akademik\s+məzuniyyət[\p{L}\p{N}_]*|kredit\s+borc[\p{L}\p{N}_]*|kreditin\s+tanınması|kredit\s+tanınma[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 8.8, label: 'akademik məzuniyyət / kredit' },
      { pattern: /(?<![\p{L}\p{N}_])(?:sillabus[\p{L}\p{N}_]*|transkript[\p{L}\p{N}_]*|diplom[\p{L}\p{N}_]*|köçürülmə[\p{L}\p{N}_]*|tələbə\s+bərpa[\p{L}\p{N}_]*|attestat[\p{L}\p{N}_]*|akademik\s+arayış[\p{L}\p{N}_]*|tədris\s+plan[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 7.5, label: 'tədris sənədi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:academic\s+leave|transcript|credit\s+recognition|syllabus|student\s+transfer|diploma)(?![\p{L}\p{N}_])/giu, weight: 7.2, label: 'academic affairs' },
      { pattern: /(?<![\p{L}\p{N}_])(?:академический\s+отпуск|транскрипт|перевод\s+студента|диплом|учебный\s+план)(?![\p{L}\p{N}_])/giu, weight: 7.2, label: 'учебный процесс' },
    ],
  },
  {
    unitId: 'unit-magistratura',
    defaultSubjectAz: 'Magistratura və doktorantura üzrə müraciət',
    keywords: [
      { pattern: /magistratura\s+və\s+doktorantura\s+şöbə[\p{L}\p{N}_]*/giu, weight: 8.0, label: 'Magistratura və doktorantura şöbəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:magistratura[\p{L}\p{N}_]*|doktorantura[\p{L}\p{N}_]*|dissertantura[\p{L}\p{N}_]*|müdafiə\s+şurası|dissertasiya[\p{L}\p{N}_]*|plagiat[\p{L}\p{N}_]*|elmi\s+rəhbər[\p{L}\p{N}_]*|avtoreferat[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 7.8, label: 'magistratura/doktorantura' },
      { pattern: /(?<![\p{L}\p{N}_])(?:master'?s\s+thesis|doctoral|dissertation|defense\s+council|plagiarism\s+check)(?![\p{L}\p{N}_])/giu, weight: 7.0, label: 'graduate studies' },
      { pattern: /(?<![\p{L}\p{N}_])(?:магистратура|докторантура|диссертация|диссертационный\s+совет|плагиат)(?![\p{L}\p{N}_])/giu, weight: 7.0, label: 'магистратура и докторантура' },
    ],
  },
  {
    unitId: 'unit-xarici-telebe',
    defaultSubjectAz: 'Əcnəbi tələbələrlə iş və viza/miqrasiya müraciəti',
    executionType: 'Viza üçün',
    keywords: [
      { pattern: /xarici\s+tələbələrlə\s+iş\s+şöbə[\p{L}\p{N}_]*/giu, weight: 8.5, label: 'Xarici tələbələr şöbəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:əcnəbi\s+tələbə[\p{L}\p{N}_]*|xarici\s+tələbə[\p{L}\p{N}_]*|hazırlıq\s+fakültə[\p{L}\p{N}_]*|viza[\p{L}\p{N}_]*|miqrasiya[\p{L}\p{N}_]*|müvəqqəti\s+yaşayış)(?![\p{L}\p{N}_])/giu, weight: 8.2, label: 'əcnəbi tələbə və viza' },
      { pattern: /(?<![\p{L}\p{N}_])(?:foreign\s+student|international\s+student|student\s+visa|migration\s+service|preparatory\s+faculty)(?![\p{L}\p{N}_])/giu, weight: 7.8, label: 'foreign student visa' },
      { pattern: /(?<![\p{L}\p{N}_])(?:иностранн[\p{L}\p{N}_]+\s+студент[\p{L}\p{N}_]*|студенческая\s+виза|миграция|подготовительный\s+факультет)(?![\p{L}\p{N}_])/giu, weight: 7.8, label: 'иностранные студенты' },
    ],
  },
  {
    unitId: 'unit-beynelxalq',
    defaultSubjectAz: 'Beynəlxalq əlaqələr və mübadilə proqramı müraciəti',
    keywords: [
      { pattern: /beynəlxalq\s+əlaqələr\s+şöbə[\p{L}\p{N}_]*/giu, weight: 8.0, label: 'Beynəlxalq əlaqələr şöbəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:erasmus\+?|memorandum[\p{L}\p{N}_]*|mou(?![\p{L}\p{N}_])|beynəlxalq\s+əməkdaşlıq|mübadilə\s+proqram[\p{L}\p{N}_]*|ikili\s+diplom|mevlana)(?![\p{L}\p{N}_])/giu, weight: 8.0, label: 'beynəlxalq əməkdaşlıq' },
      { pattern: /(?<![\p{L}\p{N}_])(?:international\s+cooperation|exchange\s+program|memorandum\s+of\s+understanding|dual\s+degree)(?![\p{L}\p{N}_])/giu, weight: 7.5, label: 'international relations' },
      { pattern: /(?<![\p{L}\p{N}_])(?:международное\s+сотрудничество|программа\s+обмена|меморандум|эразмус)(?![\p{L}\p{N}_])/giu, weight: 7.5, label: 'международные связи' },
    ],
  },
  {
    unitId: 'unit-maliyye',
    defaultSubjectAz: 'Maliyyə, təhsil haqqı və ödəniş üzrə müraciət',
    keywords: [
      { pattern: /maliyyə\s+təminat\s+departament[\p{L}\p{N}_]*/giu, weight: 8.0, label: 'Maliyyə Departamenti' },
      { pattern: /(?<![\p{L}\p{N}_])(?:müavinət[\p{L}\p{N}_]*|təhsil\s+haqqı|təqaüd[\p{L}\p{N}_]*|mühasibatlıq|ödəniş[\p{L}\p{N}_]*|kitab\s+pulu|investisiya[\p{L}\p{N}_]*|əməkhaqqı\s+arayış[\p{L}\p{N}_]*|satınalma[\p{L}\p{N}_]*|faktura[\p{L}\p{N}_]*|ödəniş\s+qəbz[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 7.5, label: 'maliyyə və ödəniş' },
      { pattern: /(?<![\p{L}\p{N}_])(?:tuition\s+fee|scholarship|stipend|accounting|invoice|payroll|procurement)(?![\p{L}\p{N}_])/giu, weight: 7.2, label: 'finance/tuition' },
      { pattern: /(?<![\p{L}\p{N}_])(?:оплата\s+обучения|стипендия|бухгалтерия|счет-фактура|зарплата)(?![\p{L}\p{N}_])/giu, weight: 7.2, label: 'финансы' },
    ],
  },
  {
    unitId: 'unit-kitabxana',
    defaultSubjectAz: 'Elmi Kitabxana və məlumat resursları sorğusu',
    keywords: [
      { pattern: /elmi\s+kitabxana[\p{L}\p{N}_]*/giu, weight: 8.5, label: 'Elmi Kitabxana' },
      { pattern: /(?<![\p{L}\p{N}_])(?:kitabxana[\p{L}\p{N}_]*|ebsco|oxu\s+zalı|elmi\s+kitab[\p{L}\p{N}_]*|kitab\s+fondu|elektron\s+resurs\s+bazası)(?![\p{L}\p{N}_])/giu, weight: 7.8, label: 'kitabxana və EBSCO' },
      { pattern: /(?<![\p{L}\p{N}_])(?:scientific\s+library|reading\s+hall|library\s+access)(?![\p{L}\p{N}_])/giu, weight: 7.0, label: 'library access' },
      { pattern: /(?<![\p{L}\p{N}_])(?:научная\s+библиотека|читальный\s+зал|библиотечный\s+фонд)(?![\p{L}\p{N}_])/giu, weight: 7.0, label: 'библиотека' },
    ],
  },
  {
    unitId: 'unit-pr',
    defaultSubjectAz: 'Media və mətbuat sorğusu (24 saatlıq nəzarət)',
    keywords: [
      { pattern: /ictimaiyyətlə\s+əlaqələr\s+və\s+informasiya\s+şöbə[\p{L}\p{N}_]*/giu, weight: 8.5, label: 'İctimaiyyətlə əlaqələr şöbəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:mətbuat[\p{L}\p{N}_]*|jurnalist[\p{L}\p{N}_]*|kütləvi\s+informasiya|müsahibə[\p{L}\p{N}_]*|media\s+sorğu[\p{L}\p{N}_]*|press-reliz|rəsmi\s+açıqlama|televiziya|reportaj)(?![\p{L}\p{N}_])/giu, weight: 8.2, label: 'mətbuat və media sorğusu' },
      { pattern: /(?<![\p{L}\p{N}_])(?:press\s+inquiry|media\s+request|interview\s+request|journalist|public\s+relations)(?![\p{L}\p{N}_])/giu, weight: 7.8, label: 'press/media inquiry' },
      { pattern: /(?<![\p{L}\p{N}_])(?:запрос\s+сми|журналист|пресс-релиз|интервью|связи\s+с\s+общественностью)(?![\p{L}\p{N}_])/giu, weight: 7.8, label: 'запрос СМИ' },
    ],
  },
  {
    unitId: 'unit-ktm',
    defaultSubjectAz: 'Keyfiyyət təminatı və akkreditasiya müraciəti',
    keywords: [
      { pattern: /keyfiyyət\s+təminatı\s+mərkəz[\p{L}\p{N}_]*/giu, weight: 8.5, label: 'Keyfiyyət Təminatı Mərkəzi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:akkreditasiya[\p{L}\p{N}_]*|tkta|keyfiyyət\s+təminat[\p{L}\p{N}_]*|özünütəhlil[\p{L}\p{N}_]*|keyfiyyət\s+monitorinq[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 8.0, label: 'akkreditasiya və TKTA' },
      { pattern: /(?<![\p{L}\p{N}_])(?:accreditation|quality\s+assurance|self-evaluation\s+report)(?![\p{L}\p{N}_])/giu, weight: 7.5, label: 'quality assurance' },
      { pattern: /(?<![\p{L}\p{N}_])(?:аккредитация|обеспечение\s+качества|самоанализ)(?![\p{L}\p{N}_])/giu, weight: 7.5, label: 'качество образования' },
    ],
  },
  {
    unitId: 'unit-itm',
    defaultSubjectAz: 'İT Mərkəzi və SEMS texniki dəstək müraciəti',
    keywords: [
      { pattern: /informasiya\s+texnologiyalar[ıi]\s+m[əe]rk[əe]z[\p{L}\p{N}_]*/giu, weight: 8.5, label: 'İT Mərkəzi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:sems(?![\p{L}\p{N}_])|parol[\p{L}\p{N}_]*|[şs]ifr[əe]\s+b[əe]rpa[\p{L}\p{N}_]*|elektron\s+kabinet[\p{L}\p{N}_]*|bloklan[ıi]b|kibert[əe]hl[üu]k[əe]sizlik\s+insident[\p{L}\p{N}_]*|sistem\s+x[əe]tas[ıi]|portal\s+giri[şs])(?![\p{L}\p{N}_])/giu, weight: 8.5, label: 'SEMS və elektron kabinet' },
      { pattern: /(?<![\p{L}\p{N}_])(?:password\s+reset|portal\s+login|cybersecurity\s+incident|technical\s+support|it\s+center)(?![\p{L}\p{N}_])/giu, weight: 7.2, label: 'IT support' },
      { pattern: /(?<![\p{L}\p{N}_])(?:сброс\s+пароля|личный\s+кабинет|техническая\s+поддержка|кибербезопасность)(?![\p{L}\p{N}_])/giu, weight: 7.2, label: 'ИТ поддержка' },
    ],
  },
  {
    unitId: 'unit-elm-innovasiya',
    defaultSubjectAz: 'Elmi fəaliyyət, konfrans və innovasiya müraciəti',
    keywords: [
      { pattern: /elmi\s+fəaliyyətin\s+təşkili\s+və\s+innovasiyalar\s+mərkəz[\p{L}\p{N}_]*/giu, weight: 8.5, label: 'Elm və innovasiyalar Mərkəzi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:konfrans[\p{L}\p{N}_]*|elmi\s+tədqiqat[\p{L}\p{N}_]*|qrant[\p{L}\p{N}_]*|patent[\p{L}\p{N}_]*|innovasiya[\p{L}\p{N}_]*|startap[\p{L}\p{N}_]*|simpozium[\p{L}\p{N}_]*|scopus|web\s+of\s+science)(?![\p{L}\p{N}_])/giu, weight: 7.2, label: 'elmi tədqiqat və konfrans' },
      { pattern: /(?<![\p{L}\p{N}_])(?:scientific\s+conference|research\s+grant|patent|innovation)(?![\p{L}\p{N}_])/giu, weight: 7.0, label: 'research & innovation' },
      { pattern: /(?<![\p{L}\p{N}_])(?:научная\s+конференция|грант|патент|инновации|исследование)(?![\p{L}\p{N}_])/giu, weight: 7.0, label: 'наука и инновации' },
    ],
  },
  {
    unitId: 'unit-psixoloji',
    defaultSubjectAz: 'Psixoloji yardım Sektoruna məxfi dəstək müraciəti',
    keywords: [
      { pattern: /psixoloji\s+yardım\s+sektor[\p{L}\p{N}_]*/giu, weight: 8.5, label: 'Psixoloji yardım Sektoru' },
      { pattern: /psixoloji\s+(?:yardım|dəstək|vəziyyət|gərginlik|sarsıntı|problemim|travma|müayinə)[\p{L}\p{N}_]*/giu, weight: 8.5, label: 'psixoloji dəstək' },
      { pattern: /psixoloq(?:a|un)?\s+(?:müraciət|qəbul|dəstək|yardım)[\p{L}\p{N}_]*/giu, weight: 8.5, label: 'psixoloq qəbulu' },
      { pattern: /(?<![\p{L}\p{N}_])(?:panik\s+atak[\p{L}\p{N}_]*|depressiya[\p{L}\p{N}_]*|stress\s+vəziyyət[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 8.0, label: 'psixoloji hal' },
    ],
  },
  {
    unitId: 'unit-tim',
    defaultSubjectAz: 'Tələbə İnkişaf Mərkəzi və tələbə təşəbbüsü müraciəti',
    keywords: [
      { pattern: /tələbə\s+inkişaf\s+mərkəz[\p{L}\p{N}_]*/giu, weight: 8.5, label: 'Tələbə İnkişaf Mərkəzi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:tələbə\s+klubu|hakaton[\p{L}\p{N}_]*|tələbə\s+təşəbbüs[\p{L}\p{N}_]*|debat\s+klubu|tələbə\s+təlim[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 7.2, label: 'tələbə klubları və hakaton' },
    ],
  },
  {
    unitId: 'unit-karyera',
    defaultSubjectAz: 'Karyera və məzunlarla iş mərkəzi müraciəti',
    keywords: [
      { pattern: /karyera\s+və\s+məzunlarla\s+iş\s+mərkəz[\p{L}\p{N}_]*/giu, weight: 8.5, label: 'Karyera və məzunlarla iş Mərkəzi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:istehsalat\s+təcrübə[\p{L}\p{N}_]*|karyera\s+yarmarka[\p{L}\p{N}_]*|məzun\s+sorğu[\p{L}\p{N}_]*|vakansiya[\p{L}\p{N}_]*|staj\s+proqram[\p{L}\p{N}_]*|tövsiyə\s+məktubu)(?![\p{L}\p{N}_])/giu, weight: 7.2, label: 'karyera və istehsalat təcrübəsi' },
    ],
  },
  {
    unitId: 'unit-humanitar',
    defaultSubjectAz: 'Humanitar məsələlər, yataqxana və sosial dəstək müraciəti',
    keywords: [
      { pattern: /humanitar\s+məsələlər\s+və\s+gənclər\s+siyasəti\s+şöbə[\p{L}\p{N}_]*/giu, weight: 8.5, label: 'Humanitar məsələlər şöbəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:yataqxana[\p{L}\p{N}_]*|tələbə\s+şəhərciyi|sosial\s+dəstək|könüllü[\p{L}\p{N}_]*|gənclər\s+təşkilat[\p{L}\p{N}_]*|sosial\s+güzəşt[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 7.5, label: 'yataqxana və sosial dəstək' },
    ],
  },
  {
    unitId: 'unit-sabah',
    defaultSubjectAz: 'SABAH Mərkəzi üzrə tədris müraciəti',
    keywords: [
      { pattern: /sabah\s+mərkəz[\p{L}\p{N}_]*/giu, weight: 8.8, label: 'SABAH Mərkəzi' },
      { pattern: /(?<![\p{L}\p{N}_])sabah\s+(?:qrup[\p{L}\p{N}_]*|tələbə[\p{L}\p{N}_]*|tədris[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 8.0, label: 'SABAH qrupları' },
    ],
  },
  {
    unitId: 'unit-medeniyyet',
    defaultSubjectAz: 'Mədəniyyət-yaradıcılıq Mərkəzi üzrə müraciət',
    keywords: [
      { pattern: /mədəniyyət-yaradıcılıq\s+mərkəz[\p{L}\p{N}_]*/giu, weight: 8.5, label: 'Mədəniyyət-yaradıcılıq Mərkəzi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:mədəni\s+tədbir[\p{L}\p{N}_]*|festival[\p{L}\p{N}_]*|konsert[\p{L}\p{N}_]*|yaradıcılıq\s+dərnəy[\p{L}\p{N}_]*|akt\s+zalı)(?![\p{L}\p{N}_])/giu, weight: 7.2, label: 'mədəni tədbir və akt zalı' },
    ],
  },
  {
    unitId: 'unit-idman',
    defaultSubjectAz: 'İdman-sağlamlıq Mərkəzi üzrə müraciət',
    keywords: [
      { pattern: /idman-sağlamlıq\s+mərkəz[\p{L}\p{N}_]*/giu, weight: 8.5, label: 'İdman-sağlamlıq Mərkəzi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:idman\s+yarış[\p{L}\p{N}_]*|spartakiada[\p{L}\p{N}_]*|idman\s+zalı|yığma\s+komanda|şahmat\s+turnir[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 7.5, label: 'idman və yarış' },
    ],
  },
  {
    unitId: 'unit-rektorluq',
    defaultSubjectAz: 'Rektorluq və rəhbərlik səviyyəli rəsmi müraciət',
    executionType: 'İcra üçün',
    keywords: [
      { pattern: /(?<![\p{L}\p{N}_])rektorluq(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])prorektorluq[\p{L}\p{N}_]*/giu, weight: 5.5, label: 'Rektorluq' },
      { pattern: /(?<![\p{L}\p{N}_])(?:elm\s+və\s+təhsil\s+nazirliy[\p{L}\p{N}_]*|nazirlər\s+kabinet[\p{L}\p{N}_]*|dövlət\s+qurum[\p{L}\p{N}_]*|sərəncam[\p{L}\p{N}_]*|rəsmi\s+əmri?|komissiya\s+təşkil)(?![\p{L}\p{N}_])/giu, weight: 7.2, label: 'dövlət qurumu / rəsmi qərar' },
      { pattern: /(?<![\p{L}\p{N}_])(?:rüşvət[\p{L}\p{N}_]*|korrupsiya[\p{L}\p{N}_]*|pul\s+tələb|etik\s+pozuntu[\p{L}\p{N}_]*|məxfi\s+şikayət)(?![\p{L}\p{N}_])/giu, weight: 9.0, label: 'etik/korrupsiya araşdırması' },
    ],
  },
  {
    unitId: 'unit-smis',
    defaultSubjectAz: 'Ümumi kargüzarlıq və vətəndaş müraciəti',
    keywords: [
      { pattern: /sənədlər\s+və\s+müraciətlərlə\s+iş\s+şöbə[\p{L}\p{N}_]*/giu, weight: 8.0, label: 'Sənədlər və müraciətlərlə iş şöbəsi' },
      { pattern: /(?<![\p{L}\p{N}_])(?:ümumi\s+şöbə|kargüzarlıq|qeydiyyat\s+nömrəsi|arxivdən\s+surət|məktubun\s+icrası|vətəndaş\s+müraciət[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/giu, weight: 6.5, label: 'kargüzarlıq və qeydiyyat' },
    ],
  },
];

function extractVerbatimEvidenceQuotes(
  text: string,
  matchedPatterns: RegExp[]
): string[] {
  const quotes: string[] = [];
  const seen = new Set<string>();
  const normText = normalizeAzLower(text);

  for (const re of matchedPatterns) {
    if (quotes.length >= 3) break;
    const flags = `${re.flags.includes('i') ? 'i' : ''}${re.flags.includes('u') ? 'u' : ''}`;
    const localRe = new RegExp(re.source, flags);
    let m = localRe.exec(text);
    if (!m && normText.length === text.length) {
      m = localRe.exec(normText);
    }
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
    const fallbackMatched = text.slice(matchStart, matchEnd).trim();
    const candidate = slice.length >= fallbackMatched.length ? slice : fallbackMatched;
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
    /(?<![\p{L}\p{N}_])(?:sabahk[ıi]\s+imtahan|sabah\s+saat|sabah[\p{L}\p{N}_]*[\s\S]{0,45}imtahan|bug[üu]nk[üu]\s+imtahan|24\s+saat|d[əe]rhal|t[əe]cili\s+cavab|t[əe]cili\s+[şs]ifr[əe]|t[əe]cili\s+b[əe]rpa|imtahan\s+ota[ğg][ıi]n[ıi]\s+g[öo]r[əe]\s+bilmir|urgent|немедленно|срочно)(?![\p{L}\p{N}_])/iu.test(
      norm
    )
  ) {
    return 'IMMEDIATE_24H';
  }

  if (
    /(?<![\p{L}\p{N}_])(?:aidiyyəti\s+üzrə\s+göndər|səlahiyyətə\s+aid\s+olmayan|surəti\s+göndərilsin|digər\s+quruma\s+yönləndir|maddə\s*7\.10)(?![\p{L}\p{N}_])/iu.test(
      norm
    )
  ) {
    return 'FORWARDING_3D';
  }

  if (
    /(?<![\p{L}\p{N}_])(?:komissiya\s+yaradılsın|çoxbölməli\s+yoxlama|əlavə\s+araşdırma|təftiş|extended\s+investigation)(?![\p{L}\p{N}_])/iu.test(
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
  const inputTrimmed = (text || '').trim();
  const rawText =
    opts?.isScan && opts?.filename && inputTrimmed === opts.filename.trim()
      ? ''
      : inputTrimmed;

  // Un-OCR'd scan guard: never classify an unread scan as spam or use filename as transcribed_text
  if (opts?.isScan && rawText.length < 15) {
    const slaMeta = getSlaMeta('STANDARD_STATUTORY');
    return {
      is_bdu_relevant: true,
      unit_id: 'unit-smis',
      secondary_unit_id: null,
      co_executors: [],
      sla_tier: 'STANDARD_STATUTORY',
      law_article: slaMeta.law_article,
      confidence: 40,
      evidence_quotes_az: [],
      subject_title_az: buildSubjectFromText('', 'Skan edilmiş sənəd — əl ilə yoxlama', opts?.filename),
      summary_az: 'Skan edilmiş sənədin mətni oflayn rejimdə oxunmadı — əl ilə yoxlama tələb olunur.',
      derkenar_az: buildAutoDerkenarAz({
        unitId: 'unit-smis',
        summaryAz: 'skan edilmiş sənədin əl ilə yoxlanılması',
        slaWorkingDays: slaMeta.working_days,
        executionType: 'İcra üçün',
      }),
      handwritten_signature_detected: false,
      transcribed_text: rawText,
      injection_suspected: false,
      special_category_health_detected: Boolean(opts?.m216Triggered),
      reason_az: 'Skan mətni oflayn rejimdə oxunmadı — əl ilə yoxlama tələb olunur',
    };
  }

  const normText = normalizeAzLower(rawText);
  const injection = scanPromptInjection(rawText, opts?.isScan ? 'scan' : 'text');
  const m216Check = detectSpecialCategoryM216(rawText);
  const specialCategoryDetected = Boolean(opts?.m216Triggered || m216Check.triggered);

  // Exclude negated signature phrases ("imzasız", "imza yoxdur") and never inspect filename
  const normForHandwritten = normText
    .replace(/(?<![\p{L}\p{N}_])imzas[ıi]z[\p{L}\p{N}_]*/gu, ' ')
    .replace(/(?<![\p{L}\p{N}_])imza\s+yox[\p{L}\p{N}_]*/gu, ' ');
  const handwrittenDetected = Boolean(
    opts?.isScan &&
      /(?<![\p{L}\p{N}_])(?:imza|imzalad[ıi]|əlyazma|möh[üu]?r)/u.test(normForHandwritten)
  );

  // 1. Check Spam / Out-of-scope guard first
  const meaningfulChars = rawText.replace(/[\s\p{P}\p{S}]/gu, '');
  let spamScore = 0;
  const spamMatchedPatterns: RegExp[] = [];
  const spamLabels: string[] = [];
  for (const sp of SPAM_PATTERNS) {
    sp.pattern.lastIndex = 0;
    if (sp.pattern.test(normText)) {
      spamScore += sp.weight;
      spamMatchedPatterns.push(sp.pattern);
      spamLabels.push(sp.label);
    }
  }

  const hasBduCue = BDU_CONTEXT_CUES.some((re) => re.test(normText));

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
      const matches = normText.match(kw.pattern);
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
      /psixolo|depress|panik|stress/i.test(normText)
    ) {
      score += 5.0;
    }

    unitScores.set(rule.unitId, { score, matchedPatterns, labels, rule });
  }

  // Boost canonical units matched via BDU 306-staff / 170-subdepartment Excel directory
  // (avoid boosting an employee's own faculty over HR for explicit staff leave/resignation petitions)
  const hrRuleScore = unitScores.get('unit-hr')?.score ?? 0;
  const isClearHrPetition = hrRuleScore >= 7.5;
  const dirSignals = matchStaffAndSubdepartments(rawText);
  for (const sig of dirSignals) {
    const bucket = unitScores.get(sig.unitId);
    if (!bucket) continue;
    if (isClearHrPetition && sig.unitId.startsWith('fac-') && !sig.isAddressee) {
      // Still allow as secondary/co-executor context without beating HR
      bucket.score += Math.min(2.0, sig.weight * 0.45);
    } else {
      bucket.score += sig.weight;
    }
    if (!bucket.labels.includes(sig.labelAz)) {
      bucket.labels.push(sig.labelAz);
    }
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
      confidence: isGibberishOrEmpty ? 84 : 91,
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

  // Compute realistic confidence on 0-100 integer scale
  const margin = runnerUp ? Math.max(0, primary.score - runnerUp.score) : primary.score;
  let confidence =
    primary.score >= 8
      ? Math.min(96, Math.round(84 + Math.min(margin, 6) * 2))
      : primary.score >= 4
        ? Math.min(86, Math.round(72 + Math.min(margin, 5) * 2.5))
        : 61;
  if (m713.locked) {
    confidence = Math.max(confidence, 92);
  }
  confidence = Math.max(0, Math.min(100, Math.round(confidence)));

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
