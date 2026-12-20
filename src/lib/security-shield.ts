import crypto from 'node:crypto';
import { BDU_OFFICIAL_UNITS, OFFICIAL_UNIT_IDS } from './taxonomy';
import { BDU_STAFF_DIRECTORY } from './staff-directory';
import type { FraudFlag, PiiVaultItem, SlaTier } from './types';

function getSecret(): string {
  return process.env.RELAY_AUDIT_SECRET || 'relay-local-fallback-audit-secret-bdu-2026';
}

function normalizeAzLower(input: string): string {
  return input.replace(/İ/g, 'i').replace(/I/g, 'ı').toLowerCase();
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const STATIC_ALLOWLIST_TERMS: string[] = [
  'Bakı Dövlət Universiteti',
  'Bakı Dövlət Universitetinin',
  'Bakı Dövlət Universitetinə',
  'Bakı Dövlət Universitetində',
  'Bakı Dövlət Universitetindən',
  'Rektorluq',
  'Rektorluğu',
  'Rektorluğuna',
  'Rektorluğun',
  'Fakültəsi',
  'Fakültəsinin',
  'Fakültəsinə',
  'Kafedrası',
  'Kafedrasının',
  'Kafedrasına',
  'Mərkəzi',
  'Mərkəzinin',
  'Mərkəzinə',
  'Şöbəsi',
  'Şöbəsinin',
  'Şöbəsinə',
  'Departamenti',
  'Departamentinin',
  'Departamentinə',
  'Dekanlığı',
  'Dekanlığının',
  'Dekanlığına',
  'ƏRİZƏ',
  'ƏMR',
  'Qanun',
  'Maddə',
  'SİMA',
  'ASAN',
  'AzDOC',
  'SEMS',
  'FZ-304',
  '1308-IVQ',
  '998-IIIQ',
  'VM-4183',
  'info@bsu.edu.az',
  'Zahid Xəlilov',
  'Z. Xəlilov',
  'Akademik Zahid Xəlilov',
];

function buildUnitAllowlistPatterns(): RegExp[] {
  const patterns: RegExp[] = [];
  for (const unit of BDU_OFFICIAL_UNITS) {
    const escaped = escapeRegExp(unit.name_az);
    patterns.push(new RegExp(`${escaped}(?:n[ıiuü]n|n[əa]|d[əa]|d[əa]n|y[əa])?`, 'gi'));
    // Also protect common inflected faculty/center forms when ending vowel shifts
    if (/[iıuü]$/i.test(unit.name_az)) {
      const stem = escapeRegExp(unit.name_az.slice(0, -1));
      patterns.push(new RegExp(`${stem}[iıuü](?:n[ıiuü]n|n[əa]|d[əa]|d[əa]n)?`, 'gi'));
    }
  }
  for (const term of STATIC_ALLOWLIST_TERMS) {
    patterns.push(new RegExp(escapeRegExp(term), 'gi'));
  }
  return patterns;
}

const AZ_WORD_BOUNDARY_START = '(?<![A-Za-z0-9ƏəÖöÜüİıĞğÇçŞş_])';
const AZ_WORD_BOUNDARY_END = '(?![A-Za-z0-9ƏəÖöÜüİıĞğÇçŞş_])';

const ALLOWLIST_PATTERNS = buildUnitAllowlistPatterns();

function getProtectedRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const re of ALLOWLIST_PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length > 0) {
        ranges.push([m.index, m.index + m[0].length]);
      }
      if (m.index === re.lastIndex) re.lastIndex += 1;
    }
  }
  // Protect already-inserted placeholder tokens [CAT_n]
  const tokenRe = /\[(?:FIN|SV|TEL|EMAIL|BANK|DOGUM|UNVAN|AD)_\d+\]/g;
  let tm: RegExpExecArray | null;
  while ((tm = tokenRe.exec(text)) !== null) {
    ranges.push([tm.index, tm.index + tm[0].length]);
  }
  return ranges;
}

function overlapsRange(start: number, end: number, ranges: Array<[number, number]>): boolean {
  for (const [rStart, rEnd] of ranges) {
    if (start < rEnd && end > rStart) {
      return true;
    }
  }
  return false;
}

const GENERIC_BSU_LOCAL_PARTS = new Set([
  'info',
  'rektorluq',
  'rector',
  'rectorate',
  'rektora',
  'telebeden',
  'muraciet',
  'muracietler',
  'office',
  'admin',
  'support',
  'contact',
  'mail',
  'noreply',
  'no-reply',
  'hr',
  'pr',
  'press',
  'media',
  'sems',
  'azdoc',
  'dekanliq',
  'dean',
  'deanery',
  'faculty',
  'library',
  'kitabxana',
  'qebul',
  'admission',
  'admissions',
  'iro',
  'iso',
  'irl',
  'international',
  'beynelxalq',
  'magistratura',
  'doktorantura',
  'maliyye',
  'finance',
  'elm',
  'science',
  'alumni',
  'karyera',
  'arxiv',
  'archive',
  'diplom',
  'karguzarliq',
  'tim',
  'ktm',
  'itm',
  'ttiom',
  'smis',
  'psixoloji',
  'sabah',
  'ekologiya',
  'huquq',
  'filologiya',
  'fizika',
  'kimya',
  'biologiya',
  'tarix',
  'cografiya',
  'geologiya',
  'jurnalistika',
  'serqsunasliq',
  'sep',
  'ism',
  'trk',
  'bmi',
  'mr',
]);

function isGenericInstitutionalBsuEmail(email: string): boolean {
  const lower = email.toLowerCase();
  const atIdx = lower.indexOf('@');
  if (atIdx < 0) return false;
  const local = lower.slice(0, atIdx);
  const domain = lower.slice(atIdx + 1);
  if (domain !== 'bsu.edu.az' && !domain.endsWith('.bsu.edu.az') && domain !== 'bsu.az') {
    return false;
  }
  if (GENERIC_BSU_LOCAL_PARTS.has(local)) {
    return true;
  }
  const parts = local.split(/[._-]+/).filter(Boolean);
  if (parts.length > 0 && parts.every((p) => GENERIC_BSU_LOCAL_PARTS.has(p) || p === 'bdu' || p === 'bsu')) {
    return true;
  }
  return false;
}

const STANDALONE_CODE_EXCLUSIONS = new Set([
  'COVID19',
  'ISO9001',
  'SHA256',
  'BDU2024',
  'BDU2025',
  'BDU2026',
  'BDU2027',
  'SEMS123',
  'AZDOC26',
  'WINDOWS',
  'BASE64',
]);

const NON_NAME_CAPITALIZED_WORDS = new Set([
  // Azerbaijani institutional, legal, academic & document words
  'Bakı',
  'Bakıda',
  'Bakının',
  'Bakü',
  'Azərbaycan',
  'Azərbaycanın',
  'Dövlət',
  'Universiteti',
  'Universitetinin',
  'Universitetinə',
  'Universitetində',
  'Universitetindən',
  'Universitet',
  'Üniversitesi',
  'Fakültəsi',
  'Fakültəsinin',
  'Fakültəsinə',
  'Fakültəsində',
  'Fakültə',
  'Fakultəsi',
  'Fakultəsinin',
  'Fakültesi',
  'Kafedrası',
  'Kafedrasının',
  'Kafedrasına',
  'Kafedra',
  'Rektorluğu',
  'Rektorluğuna',
  'Rektorluq',
  'Rektoru',
  'Rektor',
  'Rektorlar',
  'Rəhbərlik',
  'Rəhbərliyi',
  'Mərkəzi',
  'Mərkəzinin',
  'Mərkəzinə',
  'Mərkəzində',
  'Mərkəz',
  'Şöbəsi',
  'Şöbəsinin',
  'Şöbəsinə',
  'Şöbə',
  'Departamenti',
  'Departamentinin',
  'Departamentinə',
  'Dekanlığı',
  'Dekanlığının',
  'Dekanlığına',
  'Dekanı',
  'Dekan',
  'Dekanlık',
  'Ərizə',
  'Ərizəsi',
  'Müraciət',
  'Müraciətim',
  'Müraciətimə',
  'Müraciətimin',
  'Müraciəti',
  'Şikayət',
  'Arayış',
  'Arayışın',
  'Məktub',
  'Məktubu',
  'Məktuba',
  'Təqdimat',
  'Təşəbbüs',
  'Təklif',
  'Qanun',
  'Qanunun',
  'Qanununun',
  'Qərar',
  'Qərarı',
  'Qərarının',
  'Maddə',
  'Hörmətli',
  'Hörmətlə',
  'Cənab',
  'Xanım',
  'Xanim',
  'Bəy',
  'Sayın',
  'Tələbə',
  'Tələbəsi',
  'Tələbədən',
  'Tələbələrin',
  'Müəllim',
  'Müəllimi',
  'Məzun',
  'Məzunu',
  'Əməkdaş',
  'Əməkdaşı',
  'Əməkdaşları',
  'Nümayəndələri',
  'Mütəxəssis',
  'Mütəxəssisi',
  'Direktor',
  'Direktoru',
  'Müdir',
  'Müdiri',
  'Sədr',
  'Sədri',
  'Rəhbər',
  'Rəhbəri',
  'Professor',
  'Dosent',
  'Doktor',
  'Doktoru',
  'Doktorant',
  'Doktorantı',
  'Magistrant',
  'Magistrantı',
  'Aspirant',
  'Aspirantı',
  'Tyutor',
  'Tyutoru',
  'Laborant',
  'Laborantı',
  'Kargüzar',
  'Kargüzarı',
  'Mühasib',
  'Mühasibi',
  'Mühəndis',
  'Mühəndisi',
  'Hüquqşünas',
  'Hüquqşünası',
  'Müavin',
  'Müavini',
  'Katib',
  'Katibi',
  'Baş',
  'Böyük',
  'Kiçik',
  'Aparıcı',
  'Sabiq',
  'Koordinator',
  'İmza',
  'İmzalayan',
  'İmzalanma',
  'Qeydiyyat',
  'Göndərən',
  'Kimdən',
  'Kimə',
  'Vətəndaş',
  'Ərizəçi',
  'Tarix',
  'Ünvan',
  'Telefon',
  'Email',
  'Faks',
  'Mövzu',
  'Qoşma',
  'Qeyd',
  'Skan',
  'Razıyam',
  'Nazirliyi',
  'Nazirliyinin',
  'Nazirlik',
  'Komitəsi',
  'Komissiyası',
  'Komissiyasının',
  'Agentliyi',
  'İdarəsi',
  'İdarəsinə',
  'İdarə',
  'Heyətinin',
  'Akademiyası',
  'İnstitutu',
  'İnsitutu',
  'İnsitutunun',
  'Qurumu',
  'Qurumunun',
  'Şurası',
  'Fondu',
  'Fondun',
  'Fondunun',
  'Birliyinin',
  'Palatası',
  'Kollegiyasının',
  'Kabinetinin',
  'Respublika',
  'Respublikası',
  'Respublikasının',
  'Federasiyası',
  'Federasiyasının',
  'İslam',
  'Təhsil',
  'Təhsilin',
  'Təhsili',
  'Elm',
  'Elmi',
  'Elmlər',
  'Sektoru',
  'Sektoruna',
  'Bölməsi',
  'Bölməsinin',
  'Şəhərciyi',
  'Məktəbi',
  'Liseyi',
  'Kolleci',
  'İmtahan',
  'Semestr',
  'Bölmə',
  'Qrup',
  'Kurs',
  'Məsələ',
  'Sənəd',
  'Sənədin',
  'Sənədlər',
  'Nömrə',
  'Qiymət',
  'Cavab',
  'Tədris',
  'Təcrübə',
  'İstirahət',
  'İdman',
  'Sağlamlıq',
  'Akademik',
  'Məxfi',
  'Xidməti',
  'Xidmətə',
  'Səfərbərlik',
  'Hərbi',
  'Çağırış',
  'Xahiş',
  'Bununla',
  'Hazırda',
  'Hal-hazırda',
  'Əlaqə',
  'Əlaqələr',
  'Əlavə',
  'İnkişaf',
  'İnkişafı',
  'Qəbul',
  'Qəbulu',
  'Klubu',
  'Cəmiyyəti',
  'Proqramı',
  'Proqramının',
  'Layihəsi',
  'Sistemi',
  'Sistemində',
  'Hökumət',
  'Arxiv',
  'Diplom',
  'Diplomu',
  'Diplomun',
  'Attestat',
  'Attestatın',
  'Transkript',
  'Sillabus',
  'Sertifikat',
  'Konfrans',
  'Forum',
  'Forumunda',
  'Təqaüd',
  'Müavinət',
  'Məzuniyyət',
  'Ezamiyyət',
  'İnformasiya',
  'Texnologiyaları',
  'Televiziya',
  'Redaksiyası',
  'Ofis',
  'Mebel',
  'Promo',
  'Mülki',
  'Cinayət',
  'Konstitusiya',
  'İnzibati',
  'Beynəlxalq',
  'Münasibətlər',
  'İqtisadiyyat',
  'Əmək',
  'Ailə',
  'Vergi',
  'Gömrük',
  'Kommersiya',
  'Maliyyə',
  'Təminat',
  'Ekologiya',
  'Ekoloji',
  'Torpaqşünaslıq',
  'Coğrafiya',
  'Geologiya',
  'Filologiya',
  'Jurnalistika',
  'Şərqşünaslıq',
  'Kitabxanaşünaslıq',
  'Kitabxana',
  'Kitabxanası',
  'Kitabxanasının',
  'Kitabxanasına',
  'İlahiyyat',
  'Tarix',
  'Fizika',
  'Kimya',
  'Biologiya',
  'Mexanika',
  'Riyaziyyat',
  'Kibernetika',
  'Optika',
  'Kvant',
  'Atom',
  'Ümumi',
  'Nəzəri',
  'Tətbiqi',
  'Analitik',
  'Üzvi',
  'Fiziki',
  'Riyazi',
  'Diferensial',
  'Molekulyar',
  'Nanomaterialların',
  'Elektron',
  'Rəqəmsal',
  'Süni',
  'İntellekt',
  'Sosial',
  'Pedaqoji',
  'Eksperimental',
  'Tibbi',
  'Psixoloji',
  'Psixologiya',
  'Klinik',
  'Fəlsəfə',
  'Məntiq',
  'Politologiya',
  'Sosiologiya',
  'Hüquq',
  'Hüququ',
  'Hüquqşünaslıq',
  'Turizm',
  'Menecment',
  'Dizayn',
  'İvrit',
  'İngilis',
  'Rus',
  'Türk',
  'Türkoloji',
  'Ortaq',
  'Qırmızı',
  'Ürəklər',
  'Yeni',
  'Kəşflər',
  'Qadınlar',
  'Siyasətdə',
  'Yaradıcılıq',
  'Tədqiqat',
  'Mükəmməllik',
  'İnnovasiyalar',
  'Karyera',
  'Keyfiyyət',
  'İctimaiyyətlə',
  'Mətbəə',
  'Salam',
  'Merhaba',
  'Əssəlamu',
  'Əleykum',
  'Təşəkkür',
  'Təşəkkürlər',
  'Öncədən',
  'Əvvəlcədən',
  'Yazıb',
  'Bildirmək',
  'Odur',
  'Lakin',
  'Ancaq',
  'Həmçinin',
  'Eyni',
  'Sonda',
  'Zəhmət',
  'Bilmək',
  'Mümkündürsə',
  'Gələcəkdə',
  'Yuxarıda',
  'Aşağıdakı',
  'Xüsusilə',
  'Düzgün',
  'Qeyri-qanuni',
  'Müştəri',
  'Shirketimiz',
  'Mən',
  'Mənim',
  'Sizdən',
  'Sizə',
  'Sizi',
  'Sizin',
  'Biz',
  'Bizi',
  // Geographic / country / nationality / city words
  'Avropa',
  'Amerika',
  'Asiya',
  'Afrika',
  'Qafqaz',
  'Yaxın',
  'Şərq',
  'Qərb',
  'Şimal',
  'Cənub',
  'Bolonya',
  'Türkiyə',
  'Türkiye',
  'Almaniya',
  'Rusiya',
  'İran',
  'İtaliya',
  'Pakistan',
  'Pakistanın',
  'Qazaxıstan',
  'Kazakhstan',
  'Afghanistan',
  'Somalia',
  'Algeria',
  'Russia',
  'Poland',
  'Germany',
  'Turkey',
  'Italy',
  'Brazil',
  'Moskva',
  'Quba',
  'Şəmkir',
  'Şuşa',
  'Kəlbəcər',
  'Gəncə',
  'Sumqayıt',
  'Naxçıvan',
  'Şəki',
  'Lənkəran',
  'Mingəçevir',
  'Binəqədi',
  'Yasamal',
  'Nərimanov',
  'Nəsimi',
  'Səbail',
  'Xətai',
  'Sabunçu',
  'Suraxanı',
  'Xəzər',
  'Qaradağ',
  'Abşeron',
  'Astana',
  'Islamabad',
  'Lahore',
  'Lahor',
  'Gaza',
  'Wrocław',
  'Warsaw',
  'Jamshoro',
  'Panjgur',
  'Haripur',
  'Mianwali',
  'Tipaza',
  'İstanbul',
  'Ankara',
  'Kiyev',
  'Xarkov',
  'Rostov',
  'Saratov',
  'Tambov',
  'Moldova',
  'Kosovo',
  'Krakov',
  // Turkish institutional / doc words
  'Cumhuriyeti',
  'Devleti',
  'Kurum',
  'Konu',
  'İlgili',
  'Birim',
  'Doktora',
  'Başvuru',
  'Dosyası',
  'Lisansüstü',
  'Eğitim',
  'Mektubu',
  'Tez',
  'Önerisi',
  'Özgeçmiş',
  'Diyanet',
  'İşleri',
  'Başkanlığı',
  'Millî',
  'Bakanlığı',
  'Büyükşehir',
  'Belediyesi',
  'Ulaştırma',
  'Altyapı',
  'Yükseköğretim',
  'Kurulu',
  'Sayfa',
  'Saygılarımla',
  // English non-name words (greetings, headers, academic, months, titles)
  'Dear',
  'Hello',
  'Hi',
  'Greetings',
  'Respected',
  'Sir',
  'Madam',
  'Colleagues',
  'Team',
  'Officials',
  'Representatives',
  'Members',
  'President',
  'Director',
  'Head',
  'Office',
  'Department',
  'Faculty',
  'University',
  'College',
  'Institute',
  'Academy',
  'School',
  'Center',
  'Centre',
  'Committee',
  'Commission',
  'Ministry',
  'Government',
  'Republic',
  'State',
  'National',
  'Federal',
  'International',
  'Global',
  'Mobility',
  'Admissions',
  'Admission',
  'Scholarship',
  'Scholarships',
  'Grant',
  'Program',
  'Programme',
  'Exchange',
  'Visiting',
  'Semester',
  'Undergraduate',
  'Graduate',
  'Postgraduate',
  'Bachelor',
  'Master',
  'Masters',
  'Doctoral',
  'PhD',
  'Student',
  'Students',
  'Applicant',
  'Applicants',
  'Subject',
  'From',
  'To',
  'Cc',
  'Bcc',
  'Sent',
  'Date',
  'Ref',
  'Page',
  'Sincerely',
  'Regards',
  'Best',
  'Kind',
  'Warm',
  'Respectfully',
  'Thanks',
  'Thank',
  'Yours',
  'Faithfully',
  'Truly',
  'Inquiry',
  'Enquiry',
  'Request',
  'Application',
  'Acceptance',
  'Invitation',
  'Offer',
  'Letter',
  'Conditional',
  'Provisional',
  'Official',
  'Academic',
  'Transcript',
  'Certificate',
  'Diploma',
  'Bonafide',
  'Medium',
  'Instruction',
  'English',
  'Russian',
  'Arabic',
  'Turkish',
  'Azerbaijani',
  'Pakistani',
  'Algerian',
  'Somali',
  'Afghan',
  'Brazilian',
  'Spring',
  'Fall',
  'Autumn',
  'Winter',
  'Summer',
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
  'Computer',
  'Science',
  'Information',
  'Technology',
  'Artificial',
  'Intelligence',
  'Engineering',
  'Biomedical',
  'Medical',
  'Laboratory',
  'Clinical',
  'Biochemistry',
  'Microbiology',
  'Molecular',
  'Biology',
  'Chemistry',
  'Physics',
  'Mathematics',
  'Psychology',
  'Economics',
  'Management',
  'Business',
  'Administration',
  'Journalism',
  'Law',
  'Laws',
  'Private',
  'Public',
  'Constitutional',
  'Contract',
  'Political',
  'Regional',
  'Cultural',
  'Studies',
  'Relations',
  'Education',
  'Literature',
  'Orthodontics',
  'Implant',
  'Dentistry',
  'Stomatology',
  'Human',
  'Resources',
  'Architecture',
  'Infrastructure',
  'Vision',
  'System',
  'Detection',
  'Anti',
  'Cheating',
  'Software',
  'Linux',
  'Cloud',
  'Proxmox',
  'OpenNebula',
  'Podman',
  'DocuSign',
  'Outlook',
  'Android',
  'Gmail',
  'WhatsApp',
  'Microsoft',
  'Word',
  'Excel',
  'Scopus',
  'EBSCO',
  'Minhaj',
  'Siberian',
  'Kuban',
  'Merito',
  'Campus',
  'Eurasian',
  'Islamic',
  'Higher',
  'Foreign',
  'Affairs',
  'Matriculation',
  'Intermediate',
  'General',
  'Special',
  'Fully',
  'Funded',
  'Short',
  'Collaboration',
  'Internship',
  // Russian non-name words
  'Здравствуйте',
  'Уважаемые',
  'Уважаемый',
  'Уважаемая',
  'Республики',
  'Бакинский',
  'Государственный',
  'Университет',
  'Факультет',
  'Журналистика',
  'Казахстана',
  'России',
  'Заранее',
  'Подскажите',
  'Если',
  'Каковы',
  'Какие',
  'Какова',
  'Получите',
  'Меня',
  'Уважением',
  'Fin',
  'Fın',
  'FİN',
  'FIN',
  'Tel',
  'İmza',
  'Imza',
  'Tarix',
  'Mobil',
  'Əlaqə',
  'Elaqe',
]);

const KNOWN_ACRONYMS_UPPER = new Set([
  'BDU', 'BSU', 'ADPU', 'UNEC', 'TKTA', 'DİM', 'DIM', 'AAK', 'YÖK', 'YOK',
  'ÖSYM', 'OSYM', 'YKS', 'DGS', 'HEC', 'GPA', 'CGPA', 'IELTS', 'MOI', 'TRP',
  'PKR', 'USD', 'EUR', 'AZN', 'CNIC', 'NOC', 'DAE', 'WSB', 'VDI', 'GPU',
  'LXC', 'DMS', 'APA', 'ZAB', 'DOST', 'ƏMAS', 'EMAS', 'DSMF', 'SEMS', 'AZDOC',
  'SİMA', 'SIMA', 'ASAN', 'PDF', 'DOCX', 'HTML', 'HTTP', 'HTTPS', 'COVID',
  'ISO', 'SHA', 'LLB', 'BBA', 'MLT', 'SSC', 'HSSC', 'ICS', 'MOFA', 'IBCC',
  'IIUI', 'RLKU', 'UNISO', 'UNRWA', 'ENCCEJA', 'COMSATS', 'WSEC', 'EBSCO',
  'EU', 'UK', 'US', 'USA', 'UN', 'AI', 'IT', 'CV', 'HR', 'PR', 'SEP', 'TRK',
  'BMI', 'ISM', 'KTM', 'TIM', 'ITM', 'TTİOM', 'TTIOM', 'SMİŞ', 'SMIS', 'IRO',
  'SABAH', 'QNV', 'EML', 'JPG', 'PNG', 'HEIC', 'OCR', 'LLM', 'API', 'URL',
  'FIN', 'FİN', 'PIN', 'TEL', 'MOB', 'FAX', 'ID',
]);

const NON_NAME_WORDS_NORM = new Set(
  Array.from(NON_NAME_CAPITALIZED_WORDS, (w) => normalizeAzLower(w))
);

function isNonNameWord(word: string, allowAllCaps = false): boolean {
  if (!word) return true;
  const trimmed = word.replace(/^[("'«„\[*]+|[)"'»”\]*,.;:!?]+$/g, '');
  if (trimmed.length < 2) return true;
  if (/\d/.test(trimmed)) return true;
  const upper = trimmed.toUpperCase();
  if (KNOWN_ACRONYMS_UPPER.has(upper)) return true;
  if (NON_NAME_CAPITALIZED_WORDS.has(trimmed)) return true;
  const norm = normalizeAzLower(trimmed);
  if (NON_NAME_WORDS_NORM.has(norm)) return true;
  // In unanchored contexts, reject short pure all-caps acronyms (2-6 chars)
  if (!allowAllCaps && /^[\p{Lu}]{2,6}$/u.test(trimmed)) return true;
  // Even in anchored contexts, reject 2-letter all-caps codes
  if (/^[\p{Lu}]{2}$/u.test(trimmed)) return true;
  return false;
}

const GEO_SURNAME_EXCLUSIONS_NORM = new Set([
  'kiyev',
  'xarkov',
  'rostov',
  'saratov',
  'tambov',
  'moldova',
  'kosovo',
  'krakov',
  'ulyanov',
  'sverdlov',
  'voronezh',
  'moskva',
  'ismayıllı',
  'nərimanov',
  'sabirabad',
]);

const NON_PERSON_INITIALISMS = new Set([
  'T.C.',
  'A.R.',
  'U.S.',
  'U.K.',
  'E.U.',
  'B.S.',
  'M.S.',
  'B.A.',
  'M.A.',
  'A.M.',
  'P.M.',
  'N.B.',
  'P.S.',
  'E.G.',
  'I.E.',
]);

const STAFF_FULL_NAME_NORM_SET: Set<string> = (() => {
  const set = new Set<string>();
  for (const entry of BDU_STAFF_DIRECTORY) {
    const raw = (entry.full_name || '').trim();
    const parts = raw.split(/\s+/).filter(Boolean);
    if (parts.length < 2) continue;
    const direct = normalizeAzLower(parts.join(' '));
    const rev = normalizeAzLower([...parts].reverse().join(' '));
    set.add(direct);
    set.add(rev);
  }
  return set;
})();

// Curated unambiguous Azerbaijani given names (excluding common nouns like Arzu/Ümid/Bahar/Sevinc/Azad/Ədalət)
// Used ONLY when paired with an adjacent non-stopword capitalized surname (catches -li/-lı/-soy/unanchored names!)
const AZ_COMMON_FIRST_NAMES_NORM = new Set(
  [
    // Female
    'aysu', 'nərmin', 'nermin', 'leyla', 'aysel', 'nigar', 'ləman', 'leman', 'günay', 'gunay',
    'aytən', 'ayten', 'aynur', 'aynurə', 'aynure', 'səbinə', 'sebine', 'fidan', 'şəhla', 'sehla',
    'kəmalə', 'kemale', 'mədinə', 'medine', 'zəhra', 'zehra', 'banu', 'lalə', 'lale', 'günel', 'gunel',
    'adilə', 'adile', 'afət', 'afet', 'afaq', 'aidə', 'aide', 'aliyə', 'aliye', 'aytac', 'aytəkin', 'aytekin',
    'azadə', 'azade', 'cəmalə', 'cemale', 'çinarə', 'cinare', 'dilarə', 'dilare', 'dürdanə', 'durdane',
    'eliza', 'elnarə', 'elnare', 'elmira', 'emiliya', 'esmira', 'əminə', 'emine', 'əntiqə', 'entiqe',
    'fatimə', 'fatime', 'fəridə', 'feride', 'firuzə', 'firuze', 'gülər', 'guler', 'gülşən', 'gulsen',
    'gülnar', 'gulnar', 'gülnarə', 'gulnare', 'həmidə', 'hemide', 'ilhamə', 'ilhame', 'inarə', 'inare',
    'iradə', 'irade', 'jalə', 'jale', 'könül', 'konul', 'lətifə', 'letife', 'mələk', 'melek',
    'mətanət', 'metanet', 'mehriban', 'nailə', 'naile', 'nərgiz', 'nergiz', 'nəzrin', 'nezrin',
    'nazənim', 'nazenim', 'nisə', 'nise', 'nuray', 'nurlana', 'pərvanə', 'pervane', 'ramilə', 'ramile',
    'reyhan', 'röya', 'roya', 'səidə', 'seide', 'səmra', 'semra', 'şəlalə', 'selale', 'şəbnəm', 'sebnem',
    'şölə', 'sole', 'solmaz', 'sürəyya', 'sureyya', 'təhminə', 'tehmine', 'tənzilə', 'tenzile',
    'tükəzban', 'tukezban', 'tünzalə', 'tunzale', 'ülviyyə', 'ulviyye', 'vəfa', 'vefa', 'vüsalə', 'vusale',
    'xalidə', 'xalide', 'xatirə', 'xatire', 'xəyalə', 'xeyale', 'yasəmən', 'yasemen', 'yeganə', 'yegane',
    'zərifə', 'zerife', 'zeynəb', 'zeyneb', 'zümrüd', 'zumrud', 'aydan', 'dilkəş', 'dilkes', 'arifə', 'arife',
    'gülçin', 'gulcin', 'humay', 'ilkanə', 'ilkane', 'lamiyə', 'lamiye', 'nəzakət', 'nezaket', 'səmayə', 'semaye',
    'tamarə', 'tamara', 'ulkar', 'ülkər', 'zülfiyyə', 'zulfiyye', 'məryəm', 'meryem', 'sara', 'selin',
    // Male
    'tural', 'murad', 'kamran', 'elvin', 'orxan', 'rauf', 'samir', 'vüsal', 'vusal', 'ruslan',
    'elnur', 'cavid', 'rövşən', 'rovsen', 'ələkbər', 'elekber', 'nicat', 'elçin', 'elcin', 'hüseyn', 'huseyn',
    'cəfər', 'cefer', 'məhəmməd', 'mehemmed', 'məhəmmədəli', 'məmmədəli', 'əli', 'fərid', 'ferid', 'ramil',
    'ilkin', 'turan', 'ramal', 'bəxtiyar', 'bextiyar', 'fuad', 'zaur', 'ibrahim', 'aqil', 'anar', 'azər', 'azer',
    'babək', 'babek', 'behruz', 'bəhruz', 'bəhram', 'behram', 'camal', 'cəmil', 'cemil', 'davud',
    'eldar', 'elgiz', 'elmir', 'elmar', 'elşad', 'elsad', 'elşən', 'elsen', 'emin', 'emil', 'əhməd', 'ehmed',
    'əkbər', 'ekber', 'ənvər', 'enver', 'faiq', 'fariz', 'fəqan', 'feqan', 'fərhad', 'ferhad', 'fəxri', 'fexri',
    'hikmət', 'hikmet', 'ilham', 'ilqar', 'ismayıl', 'ismayil', 'kənan', 'kenan', 'mahir', 'məlik', 'melik',
    'mirzə', 'mirze', 'muxtar', 'musa', 'nadir', 'namiq', 'nəriman', 'neriman', 'nəsib', 'nesib',
    'oqtay', 'oruc', 'pərviz', 'perviz', 'qasım', 'qasim', 'qurban', 'rafiq', 'rahim', 'rasim',
    'rəhim', 'rehim', 'rəşad', 'resad', 'rəşid', 'resid', 'rəvan', 'revan', 'rüstəm', 'rustem',
    'sabir', 'sadıq', 'sadiq', 'sahib', 'salman', 'səid', 'seid', 'sənan', 'senan', 'sərxan', 'serxan',
    'seyran', 'şahin', 'sahin', 'süleyman', 'suleyman', 'taleh', 'tərlan', 'terlan', 'tofiq',
    'vaqif', 'vahid', 'vəli', 'veli', 'vüqar', 'vuqar', 'xalid', 'xəyal', 'xeyal', 'yaşar', 'yasar',
    'yasin', 'yusif', 'ziya', 'ziyatxan', 'ataş', 'atas', 'akif', 'eltac', 'fətəli', 'feteli',
    'heydər', 'heyder', 'həmid', 'hemid', 'ilyas', 'laçın', 'lacin', 'mamoy', 'səhnam', 'sehnam',
    'tunar', 'cümşüd', 'cumsud', 'ələmdar', 'elemdar', 'məqsəd', 'asif', 'arif', 'əlif', 'xankişi',
    'dilqəm', 'qüdrət', 'səməd', 'təvəkkül', 'ülvi', 'ulvi', 'zamin', 'zəka', 'nurlan', 'şəhriyar',
  ].map((n) => normalizeAzLower(n))
);

const PII_CATEGORY_LABELS: Record<PiiVaultItem['category'], string> = {
  AD: 'Ad',
  FIN: 'FİN',
  SV: 'Ş/V',
  TEL: 'Tel',
  EMAIL: 'E-poçt',
  BANK: 'Bank',
  DOGUM: 'Doğum tarixi',
  UNVAN: 'Ünvan',
};

// Precompiled module-level Unicode regexes (avoids per-call V8 Unicode table recompilation!)
const PII_WB_S = '(?<![\\p{L}\\p{N}_])';
const PII_WB_E = '(?![\\p{L}\\p{N}_])';
const PII_CAP_WORD = '\\p{Lu}[\\p{Ll}\\p{M}]{1,28}(?:-[\\p{Lu}\\p{Ll}][\\p{Ll}\\p{M}]{1,20})?';
const PII_ANY_NAME_WORD =
  '(?:\\p{Lu}[\\p{Ll}\\p{M}]{1,28}(?:-[\\p{Lu}\\p{Ll}][\\p{Ll}\\p{M}]{1,20})?|[A-ZƏÖÜİĞÇŞА-ЯЁ]{3,28}(?:-[A-ZƏÖÜİĞÇŞА-ЯЁ]{3,20})?)';
const PII_AZ_CAP = '[A-ZƏÖÜİĞÇŞ][a-zəöüığçş]{1,28}(?:-[A-ZƏÖÜİĞÇŞa-zəöüığçş][a-zəöüığçş]{1,20})?';
const PII_AZ_NAME_WORD =
  '(?:[A-ZƏÖÜİĞÇŞ][a-zəöüığçş]{1,28}(?:-[A-ZƏÖÜİĞÇŞa-zəöüığçş][a-zəöüığçş]{1,20})?|[A-ZƏÖÜİĞÇŞ]{3,28}(?:-[A-ZƏÖÜİĞÇŞ]{3,20})?)';
const PII_SINGLE_WS = '(?:[ \\t]+|[ \\t]*\\n[ \\t]*)';
const PII_PAT_SUFFIX =
  '(?:[Oo][ğgĞG][Ll](?:[Uu](?:[Nn](?:[Uu][Nn]|[Aa]|[Dd][Aa][Nn]|[Uu]))?)|[Qq][ıiİI][Zz](?:[ıiİI](?:[Nn](?:[ıiİI][Nn]|[Aa]|[Dd][Aa][Nn]|[ıiİI]))?))';
const PII_PAT_WORD_EXACT_RE = new RegExp(`^${PII_PAT_SUFFIX}$`, 'u');
const PII_NAME_CONNECTOR = '(?:ur|ul|al|el|bin|ibn|binti|de|van|von)';
const PII_NAME_CONNECTOR_RE = new RegExp(`^${PII_NAME_CONNECTOR}$`, 'iu');

const PII_AZ_LOCATIONS =
  '(?:Bak[ıi]|G[əe]nc[əe]|Sumqay[ıi]t|Nax[çc][ıi]van|[ŞS]u[şs]a|K[əe]lb[əe]c[əe]r|[ŞS][əe]mkir|Quba|[ŞS][əe]ki|L[əe]nk[əe]ran|Ming[əe][çc]evir|[ŞS]irvan|Ab[şs]eron|X[ıi]rdalan|Qazax|A[ğg]dam|F[üu]zuli|B[əe]rd[əe]|G[öo]y[çc]ay|Q[əe]b[əe]l[əe]|[İI]smay[ıi]ll[ıi]|Masall[ıi]|Salyan|Sabirabad|Tovuz|Zaqatala|Bin[əe]q[əe]di|Yasamal|N[əe]rimanov|N[əe]simi|S[əe]bail|X[əe]tai|Sabun[çc]u|Suraxan[ıi]|X[əe]z[əe]r|Qarada[ğg]|Nizami|Pirallah[ıi])';
const PII_RESIDENCE_ADDR_RE = new RegExp(
  `(?<![\\p{L}\\p{N}_])(${PII_AZ_LOCATIONS}\\s+(?:[şs][əe]h[əe]ri|[şs][əe]h\\.?|[şs][əe]k\\.?|[şs]\\.|rayonu|ray\\.?|r\\.|q[əe]s[əe]b[əe]si|q[əe]s\\.?)(?:[^\\[\\n]{0,95}(?:\\n[^\\[\\n]{0,80}){0,2}?))(?=\\s*(?:[üu]nva-?\\s*\\n?\\s*n[ıi]nda|[üu]nvan[ıi]nda|qeydiyyatda\\s+olan|ya[şs]ayan))`,
  'giu'
);

const PII_MAIDEN_OPT = `(?:[ \\t]*\\(${PII_AZ_NAME_WORD}\\))?`;
const PII_PAT_END_BOUNDARY = `(?=(?:t[əe]r[əe]find[əe]n|TƏRƏFİNDƏN)?(?![\\p{L}\\p{N}_]))`;
const PII_CYR_CAP = '[А-ЯЁƏÖÜĞÇŞІҢҚҰҮҺ][а-яёəöüğçşıңқұүһ]{1,28}';
const PII_CYR_PAT = `${PII_CYR_CAP}(?:ович|евич|ич|овна|евна|ична|қызы|ұлы)`;

const PII_PATRONYMIC_PATTERNS: RegExp[] = [
  // 4-word AZ surname-first with two-word compound father name (e.g. "Əliyev Ələkbər.. Əli Ağa oğlu")
  new RegExp(
    `${PII_WB_S}${PII_AZ_NAME_WORD}${PII_MAIDEN_OPT}${PII_SINGLE_WS}${PII_AZ_NAME_WORD}(?:\\.{1,3})?${PII_SINGLE_WS}${PII_AZ_NAME_WORD}${PII_SINGLE_WS}(?:Ağa|Aga|Bəy|Bey|Xan|Qulu|Mirzə|Mirze|Əli|Eli|Bala|AĞA|BƏY|XAN)${PII_SINGLE_WS}${PII_PAT_SUFFIX}${PII_PAT_END_BOUNDARY}`,
    'gu'
  ),
  // "Soyad [(Maiden)] Ad Ata oğlu/qızı" FIRST so "Həsənov Fərid Samir oğlu\nFin: ..." never steals next-line label!
  new RegExp(
    `${PII_WB_S}${PII_AZ_NAME_WORD}${PII_MAIDEN_OPT}${PII_SINGLE_WS}${PII_AZ_NAME_WORD}(?:\\.{1,3})?${PII_SINGLE_WS}${PII_AZ_NAME_WORD}${PII_SINGLE_WS}${PII_PAT_SUFFIX}${PII_PAT_END_BOUNDARY}`,
    'gu'
  ),
  // "Ad Ata qızı/oğlu Soyad" (strictly same-line horizontal space before surname, never before "Label:")
  new RegExp(
    `${PII_WB_S}${PII_AZ_NAME_WORD}${PII_SINGLE_WS}${PII_AZ_NAME_WORD}${PII_SINGLE_WS}${PII_PAT_SUFFIX}[ \\t]+${PII_AZ_NAME_WORD}(?![ \\t]*:)${PII_WB_E}`,
    'gu'
  ),
  // Cyrillic 3-word patronymic
  new RegExp(
    `${PII_WB_S}(?:${PII_CYR_CAP}[ \\t]+${PII_CYR_CAP}[ \\t]+${PII_CYR_PAT}|${PII_CYR_CAP}[ \\t]+${PII_CYR_PAT}[ \\t]+${PII_CYR_CAP})${PII_WB_E}`,
    'gu'
  ),
  // Latinized Slavic patronymic
  new RegExp(
    `${PII_WB_S}${PII_CAP_WORD}[ \\t]+\\p{Lu}[\\p{Ll}]{3,22}(?:ovich|evich|ovna|evna)[ \\t]+${PII_CAP_WORD}${PII_WB_E}`,
    'gu'
  ),
  // OCR-merged 2-word + patronymic (e.g. "Hacıyeva Nuransahid qızı")
  new RegExp(
    `${PII_WB_S}${PII_AZ_NAME_WORD}${PII_SINGLE_WS}${PII_AZ_NAME_WORD}${PII_SINGLE_WS}${PII_PAT_SUFFIX}${PII_PAT_END_BOUNDARY}`,
    'gu'
  ),
];

const PII_MULTI_WORD_NAME = `${PII_ANY_NAME_WORD}(?:[ \\t]+(?:${PII_NAME_CONNECTOR}[ \\t]+)?${PII_ANY_NAME_WORD}){1,3}`;
const PII_AZ_MULTI_WORD_NAME_MAIDEN = `${PII_ANY_NAME_WORD}(?:[ \\t]*\\(${PII_ANY_NAME_WORD}\\))?(?:[ \\t]+(?:${PII_NAME_CONNECTOR}[ \\t]+)?${PII_ANY_NAME_WORD}){1,3}`;

const PII_INTRO_PATTERNS: Array<{ re: RegExp; allowLowerFirst?: boolean }> = [
  // AZ Unicode & ASCII: "Mən, Aysu Cəbrayılzadə," / "Mən Aysu Cəbrayılzadə ..." / "Men, Aysu Cebrayilzade" / "Mən AYSU CƏBRAYILZADƏ"
  {
    re: new RegExp(
      `${PII_WB_S}[Mm][əe]n(?:[ \\t]*[,—–-][ \\t]*|[ \\t]+)(${PII_AZ_MULTI_WORD_NAME_MAIDEN})(?=[,.;:(\\n]|[ \\t]+(?:v[əe]|il[əe]|haz[ıi]rda|20\\d\\d|19\\d\\d|Bak[ıi]|BDU|BSU|Az[əe]rbaycan|t[əe]l[əe]b|m[əe]zun|fak[üu]lt|universitet|ali|ixtisas|qrup|kurs|s[əe]viyy|t[əe]hsil|imtahan|diplom|aray[ıi][şs]|transkript|xahi[şs]|bildir|yaz[ıi]b|m[üu]raci[əe]t))`,
      'gu'
    ),
  },
  // AZ/TR Unicode & ASCII: "Mənim adım ...", "Menim adim ...", "Benim adım ...", "Adım və soyadım: ...", "Ad, soyad: ..."
  {
    re: new RegExp(
      `${PII_WB_S}(?:[Mm][əe]nim[ \\t]+ad[ıi]m|[Bb]enim[ \\t]+ad[ıi]m|[Aa]d[ıi]m(?:[ \\t]+v[əe][ \\t]+soyad[ıi]m)?|[Aa]d(?:,?[ \\t]+|[ \\t]+v[əe][ \\t]+)[Ss]oyad(?:[ıi]m)?|AD(?:,?[ \\t]+|[ \\t]+VƏ[ \\t]+)SOYAD)[ \\t]*:?[ \\t]+(${PII_MULTI_WORD_NAME})${PII_WB_E}`,
      'gu'
    ),
  },
  // AZ family relations (Unicode & ASCII)
  {
    re: new RegExp(
      `${PII_WB_S}(?:[Oo][ğg]lum|[Qq][ıi]z[ıi]m|[Hh][əe]yat[ \\t]+yolda[şs][ıi]m|[Aa]tam|[Aa]nam|[Qq]arda[şs][ıi]m|[Bb]ac[ıi]m)[ \\t]+(${PII_MULTI_WORD_NAME})${PII_WB_E}`,
      'gu'
    ),
  },
  // EN: "My name is ..." (supports **bold**, [brackets], lowercase first name, ALL-CAPS)
  {
    re: new RegExp(
      `${PII_WB_S}[Mm]y[ \\t]+name[ \\t]+is[ \\t]+(?:\\*\\*|\\[|"|«)?([\\p{L}][\\p{L}\\p{M}]{1,28}(?:[ \\t]+(?:${PII_NAME_CONNECTOR}[ \\t]+)?${PII_ANY_NAME_WORD}){1,3})(?:\\*\\*|\\]|"|»)?(?=[,.;:!?)\\]\\*\\n]|[ \\t]+(?:and|I\\b|from|currently|studying|applying|enrolled|writing|a\\b|an\\b|at\\b|in\\b|with\\b|who\\b|application\\b)|$)`,
      'gu'
    ),
    allowLowerFirst: true,
  },
  // EN: "I am Abdul Basir Akbar,"
  {
    re: new RegExp(
      `${PII_WB_S}I[ \\t]+am[ \\t]+(${PII_MULTI_WORD_NAME})(?=[,.;:(]|[ \\t]+(?:and\\b|from\\b|currently\\b|applying\\b|application\\b))`,
      'gu'
    ),
  },
  // EN explicit labels
  {
    re: new RegExp(
      `${PII_WB_S}(?:Full[ \\t]+Name|Student[ \\t]+Name|Applicant[ \\t]+Name|Applicant|Name)[ \\t]*:[ \\t]*(${PII_MULTI_WORD_NAME})${PII_WB_E}`,
      'gu'
    ),
  },
  // RU: "Меня зовут ..." / "Я, ..." / "ФИО: ..."
  {
    re: new RegExp(
      `${PII_WB_S}(?:[Мм]еня[ \\t]+зовут|Я,|Ф\\.?И\\.?О\\.?:)[ \\t]+(${PII_MULTI_WORD_NAME})${PII_WB_E}`,
      'gu'
    ),
  },
];

const PII_ROLE_MULTI_NAME = `${PII_ANY_NAME_WORD}(?:\\.{1,3})?(?:[ \\t]+${PII_ANY_NAME_WORD}){1,2}(?:${PII_SINGLE_WS}${PII_PAT_SUFFIX}(?:[ \\t]+${PII_ANY_NAME_WORD})?)?`;
const PII_ANCHOR_NAME_RE = new RegExp(
  `${PII_WB_S}(?:t[əe]l[əe]b[əe]si|m[üu][əe]llimi|ba[şs][ \\t]+m[üu][əe]llimi|[əe]m[əe]kda[şs][ıi]|elmi[ \\t]+[əe]m[əe]kda[şs][ıi]|elmi[ \\t]+i[şs][çc]isi|b[öo]y[üu]k[ \\t]+elmi[ \\t]+i[şs][çc]isi|m[üu]t[əe]x[əe]ssisi|m[əe]zunu|doktoru|doktorant[ıi]|magistrant[ıi]|aspirant[ıi]|tyutoru|laborant[ıi]|direktoru|m[üu]diri|dekan[ıi]|r[əe]hb[əe]ri|s[əe]dri|koordinatoru?|katibi|[Pp]rofessor|[Dd]osent|[Pp]rof\\.|[Dd]os\\.|[Dd]r\\.|[Vv][əe]t[əe]nda[şs]:?|[ƏəEe]riz[əe][çc]i:?|[Tt][əe]l[əe]b[əe]:?|[Mm][üu][əe]llim:?|[Kk]imd[əe]n:|[Gg][öo]nd[əe]r[əe]n:|[Mm][üu]raci[əe]t[çc]i:|S\\.A\\.A\\.?:|From:|[İIıi]mza:|İMZA:|\\[[İIıi]mza\\]|\\([İIıi]mza\\)|[İI]mzalayan[ \\t]+[şs][əe]xs[ \\t]+bar[əe]d[əe][ \\t]+m[əe]lumat:|Signed(?:[ \\t]+digitally)?(?:[ \\t]+via[ \\t]+[A-Za-z0-9 ]{2,24})?:(?:[ \\t]+(?:Dr\\.|Prof\\.|Mr\\.|Ms\\.|Mrs\\.))?)${PII_SINGLE_WS}(${PII_ROLE_MULTI_NAME})${PII_WB_E}`,
  'gu'
);
const PII_AZDOC_CARD_FIELD_RE = new RegExp(
  `${PII_WB_S}(?:Hardan[ \\t]+və[ \\t]+kimdən[ \\t]+daxil[ \\t]+olub|Kimdən[ \\t]+daxil[ \\t]+olub|Kimə[ \\t]+ünvanlanıb|Nəzarətə[ \\t]+götürən|Ləvğ[ \\t]+edən[ \\t]+şəxs|Ləğv[ \\t]+edən[ \\t]+şəxs|Əlavə[ \\t]+edilib)[ \\t]*\\n{1,2}[ \\t]*(${PII_ANY_NAME_WORD}(?:[ \\t]+${PII_ANY_NAME_WORD}){1,2})${PII_WB_E}`,
  'gu'
);
const PII_SUBJECT_TRAIL_NAME_RE = new RegExp(
  `${PII_WB_S}(?:Subject|Mövzu):[^\\n]{2,120}[–—-][ \\t]+(${PII_ANY_NAME_WORD}(?:[ \\t]+${PII_ANY_NAME_WORD}){1,2})(?=[ \\t]*(?:\\n|$))`,
  'gu'
);
const PII_TEREFINDEN_RE = new RegExp(
  `${PII_WB_S}(${PII_ANY_NAME_WORD}(?:${PII_SINGLE_WS}${PII_ANY_NAME_WORD}){1,2})(?=[ \\t]*\\n?[ \\t]*(?:\\([^)\\n]{0,120}\\)[ \\t]*)?(?:t[əe]r[əe]find[əe]n|TƏRƏFİNDƏN)${PII_WB_E})`,
  'gu'
);
const PII_SIGNOFF_NAME = `${PII_ANY_NAME_WORD}(?:[ \\t]+(?:${PII_NAME_CONNECTOR}[ \\t]+)?${PII_ANY_NAME_WORD}){1,2}(?:[ \\t]*\\(${PII_ANY_NAME_WORD}\\))?`;
const PII_SIGNOFF_RE = new RegExp(
  `${PII_WB_S}(?:(?:[Dd][əe]rin[ \\t]+)?[Hh][öo]rm[əe]tl[əe]|HÖRMƏTLƏ|[Ss]ayg[ıi]lar[ıi]mla|[Ss]incerely|[Yy]ours[ \\t]+(?:sincerely|faithfully|truly)|(?:[Kk]ind|[Bb]est|[Ww]arm)[ \\t]+regards|[Rr]egards|[Rr]espectfully|[Сс][ \\t]+уважением)[,!.]?[ \\t]*(?:\\n[ \\t]*){0,2}(${PII_SIGNOFF_NAME})(?=[ \\t]*(?:\\n|,|$))`,
  'gu'
);
const PII_EMAIL_DISPLAY_RE = new RegExp(
  `${PII_WB_S}(${PII_ANY_NAME_WORD}(?:[ \\t]+${PII_ANY_NAME_WORD}){1,2})(?=[ \\t]*\\n?[ \\t]*<\\[EMAIL_\\d+\\]>)`,
  'gu'
);
const PII_FOOTER_DASH_NAME_RE = new RegExp(
  `[—–-][ \\t]+(${PII_ANY_NAME_WORD}[ \\t]+${PII_ANY_NAME_WORD})[ \\t]+(?:Sayfa|Səhifə|Page)${PII_WB_E}`,
  'gu'
);
const PII_SIGNER_DOTS_RE = new RegExp(
  `[İI]mzalayan[ \\t]+[şs][əe]xs[ \\t]+bar[əe]d[əe][ \\t]+m[əe]lumat:[ \\t]+(${PII_ANY_NAME_WORD}\\.{1,3}[ \\t]+${PII_ANY_NAME_WORD})${PII_WB_E}`,
  'gu'
);

const PII_STRICT_AZ_SURNAME =
  '(?:[A-ZƏÖÜİĞÇŞ][a-zəöüığçş]{2,22}(?:ov|ova|yev|yeva|zadə|zade)(?:-[A-ZƏÖÜİĞÇŞ][a-zəöüığçş]{2,22}(?:ov|ova|yev|yeva|zadə|zade)?)?(?:un|ın|in|ün|a|ə|dan|dən|nin|nın|ya|yə|ı|i|la|lə|dır|dir)?|[A-ZƏÖÜİĞÇŞ]{3,22}(?:OV|OVA|YEV|YEVA|ZADƏ|ZADE)(?:UN|IN|İN|ÜN|A|Ə|DAN|DƏN|NİN|NIN|YA|YƏ)?)';
const PII_STRICT_SURNAME_EXACT_RE = new RegExp(`^${PII_STRICT_AZ_SURNAME}$`, 'u');
const PII_STRICT_PAIRED_RE = new RegExp(
  `${PII_WB_S}(?:(${PII_ANY_NAME_WORD})(?:[ \\t]+|[ \\t]*\\n[ \\t]*))?(${PII_STRICT_AZ_SURNAME})(?:[ \\t]+(${PII_ANY_NAME_WORD})(?:[ \\t]+(${PII_ANY_NAME_WORD}))?)?${PII_WB_E}`,
  'gu'
);
const PII_CURATED_SURNAME_CORE =
  '(?:Əli|Məmməd|Həsən|Hüseyn|Quli|Qulu|Ağa|Baba|Kərim|Rəhim|Nəsib|Cəlil|Mehdi|Fətəli|Qafar|Aydın|Əhməd|Cəfər|Səməd|Qasım|Bayram|Səfər|Hacı|Talıb|Tağı|Dadaş|Nəcəf|Cavad|İman|Pənah|Rüstəm|Muxtar|İbrahim|İsmayıl|Qurban|Mahmud|Həmid|Süleyman|Oruc|Heydər|Məlik|Xəlil|Cəbrayıl|İsgəndər|Fətulla|Məhərrəm|Abdurahman|Eli|Memmed|Hesen|Huseyn|Ali|Qasim|Kerim|Rehim|Cefer|Semed|Cebrayil|Isgender|Fetulla)(?:ov|ova|yev|yeva|zadə|zade|li|lı)(?:un|ın|in|ün|a|ə|dan|dən|nin|nın|ya|yə|ı|i)?';
const PII_CURATED_SURNAME_RE = new RegExp(
  `${PII_WB_S}(?:(${PII_AZ_NAME_WORD})[ \\t]+)?(${PII_CURATED_SURNAME_CORE})(?:[ \\t]+(${PII_AZ_NAME_WORD})(?:[ \\t]+(${PII_AZ_NAME_WORD}))?(?:[ \\t]+(${PII_PAT_SUFFIX}))?)?${PII_WB_E}`,
  'gu'
);
const PII_CAP_PAIR_RE = new RegExp(
  `${PII_WB_S}(${PII_AZ_NAME_WORD})(?:[ \\t]+|[ \\t]*\\n[ \\t]*)(${PII_AZ_NAME_WORD})${PII_WB_E}`,
  'gu'
);
const PII_ABBR_SURNAME_FIRST_RE = new RegExp(
  `${PII_WB_S}(${PII_AZ_NAME_WORD})[ \\t]+([A-ZƏÖÜİĞÇŞ]\\.[ \\t]*(?:[A-ZƏÖÜİĞÇŞ]\\.)?)${PII_WB_E}`,
  'gu'
);
const PII_ABBR_INITIALS_FIRST_RE = new RegExp(
  `${PII_WB_S}([A-ZƏÖÜİĞÇŞ]\\.[ \\t]*(?:[A-ZƏÖÜİĞÇŞ]\\.)?)[ \\t]*(${PII_AZ_NAME_WORD})${PII_WB_E}`,
  'gu'
);
const PII_SINGLE_WORD_CHANGE_PATTERNS: RegExp[] = [
  new RegExp(
    `(?:[ƏəEe]vv[əe]lki|[Kk][öo]hn[əe]|[Hh]az[ıi]rk[ıi]|hazvəki|[Yy]eni)[ \\t]+(?:ad(?:[ıi]m|[ıi]|[ıi]n[ıi]n)?|soyad(?:[ıi]m|[ıi]|[ıi]n[ıi]n)?)${PII_SINGLE_WS}(?:["«„'])?(${PII_AZ_NAME_WORD})(?:["»”'])?${PII_WB_E}`,
    'gu'
  ),
  new RegExp(
    `(?:[Rr][əe]smi|[İIıi]smim|[Aa]d[ıi]m)[ \\t]+olaraq[ \\t]+(${PII_AZ_NAME_WORD})[ \\t]+(?:il[əe][ \\t]+[əe]v[əe]z|ad[ıi][ \\t]+il[əe])`,
    'gu'
  ),
  new RegExp(
    `ad(?:[ıi]m|[ıi])[ \\t]+(?:r[əe]smi[ \\t]+olaraq[ \\t]+)?(${PII_AZ_NAME_WORD})[ \\t]+(?:ad[ıi][ \\t]+il[əe]|olaraq|il[əe][ \\t]+[əe]v[əe]z)`,
    'gu'
  ),
  new RegExp(
    `ad(?:[ıi]m|[ıi]m[ıi]n)(?:[ \\t]+texniki[ \\t]+s[əe]hv[ \\t]+n[əe]tic[əe]sind[əe]|[ \\t]+d[üu]zg[üu]n)?[ \\t]*["«„'][ \\t]*(${PII_AZ_NAME_WORD})[ \\t]*["»”']`,
    'gu'
  ),
  new RegExp(`[əe]v[əe]zin[əe][ \\t]*["«„'][ \\t]*(${PII_AZ_NAME_WORD})[ \\t]*["»”']`, 'gu'),
];
const PII_SURNAME_CHANGE_PAIR_RE = new RegExp(
  `${PII_WB_S}[Ss]oyad(?:[ıi]m|[ıi])[ \\t]+(${PII_AZ_NAME_WORD})[ \\t]+(${PII_AZ_NAME_WORD})[ \\t]+d[əe]yi[şs]diril`,
  'gu'
);

export function maskPiiLocal(text: string): {
  maskedText: string;
  items: PiiVaultItem[];
  finHmac: string | null;
  piiSummaryLabel: string;
} {
  if (!text) {
    return { maskedText: '', items: [], finHmac: null, piiSummaryLabel: '' };
  }

  let working = text;
  const items: PiiVaultItem[] = [];
  const counters: Record<PiiVaultItem['category'], number> = {
    AD: 0,
    FIN: 0,
    SV: 0,
    TEL: 0,
    EMAIL: 0,
    BANK: 0,
    DOGUM: 0,
    UNVAN: 0,
  };
  const existingByKey = new Map<string, PiiVaultItem>();
  let firstFin: string | null = null;

  const allocToken = (category: PiiVaultItem['category'], rawValue: string): string => {
    const cleanRaw = rawValue.replace(/\s+/g, ' ').trim();
    const normKey = `${category}:${category === 'FIN' ? cleanRaw.toUpperCase() : normalizeAzLower(cleanRaw)}`;
    const existing = existingByKey.get(normKey);
    if (existing) {
      return existing.token;
    }
    counters[category] += 1;
    const n = counters[category];
    const token = `[${category}_${n}]`;
    const hex = crypto.randomBytes(2).toString('hex');
    const noncedToken = `⟪PII_${category}_${n}_${hex}⟫`;
    const item: PiiVaultItem = {
      token,
      nonced_token: noncedToken,
      category,
      raw_value: cleanRaw,
    };
    items.push(item);
    existingByKey.set(normKey, item);
    if (category === 'FIN' && !firstFin) {
      firstFin = cleanRaw.toUpperCase();
    }
    return token;
  };

  const applyReplacements = (
    replacements: Array<{ start: number; end: number; replacement: string }>
  ) => {
    if (replacements.length === 0) return;
    replacements.sort((a, b) => a.start - b.start);
    const filtered: Array<{ start: number; end: number; replacement: string }> = [];
    let lastEnd = -1;
    for (const r of replacements) {
      if (r.start >= lastEnd && r.end > r.start) {
        filtered.push(r);
        lastEnd = r.end;
      }
    }
    let out = '';
    let cursor = 0;
    for (const r of filtered) {
      out += working.slice(cursor, r.start) + r.replacement;
      cursor = r.end;
    }
    out += working.slice(cursor);
    working = out;
  };

  // 1. FIN-kod (FIN): anchored first, then standalone
  {
    const protectedRanges = getProtectedRanges(working);
    const replacements: Array<{ start: number; end: number; replacement: string }> = [];

    const anchoredFinRe =
      /(?:(?:FİN|FIN)(?:\s+(?:kod(?:um|u|unuz)?|nömrə(?:si)?))?|fərdi\s+identifikasiya(?:\s+(?:kod(?:um|u)?|nömrə(?:si)?))?)[\s:№#-]+([A-Z0-9]{7})(?![A-Z0-9])/giu;
    let m: RegExpExecArray | null;
    while ((m = anchoredFinRe.exec(working)) !== null) {
      const code = m[1];
      const upper = code.toUpperCase();
      if (!/(?=.*\d)(?=.*[A-Z])/.test(upper)) continue;
      const codeStart = m.index + m[0].lastIndexOf(code);
      const codeEnd = codeStart + code.length;
      if (overlapsRange(codeStart, codeEnd, protectedRanges)) continue;
      replacements.push({ start: codeStart, end: codeEnd, replacement: allocToken('FIN', upper) });
    }

    const standaloneFinRe = /\b([A-Z0-9]{7})\b/g;
    while ((m = standaloneFinRe.exec(working)) !== null) {
      const code = m[1];
      if (!/(?=.*\d)(?=.*[A-Z])/.test(code)) continue;
      if (STANDALONE_CODE_EXCLUSIONS.has(code)) continue;
      const start = m.index;
      const end = start + code.length;
      if (overlapsRange(start, end, protectedRanges)) continue;
      // Avoid matching pieces of hyphenated/slashed statutory or doc codes (e.g. VM-4183, 1308-IVQ, AZE-12345678)
      const prevChar = start > 0 ? working[start - 1] : '';
      const nextChar = end < working.length ? working[end] : '';
      if (prevChar === '-' || nextChar === '-' || prevChar === '/' || nextChar === '/') continue;
      // Avoid matching inside IBAN or longer alphanumeric string (e.g. AZE12345678, AA1234567)
      if (/[A-Za-z0-9]/.test(prevChar) || /[A-Za-z0-9]/.test(nextChar)) continue;
      if (prevChar === '@') continue;
      if (replacements.some((r) => start < r.end && end > r.start)) continue;
      replacements.push({ start, end, replacement: allocToken('FIN', code) });
    }

    applyReplacements(replacements);
  }

  // 2. ID/Passport/Residence Permit (SV)
  {
    const protectedRanges = getProtectedRanges(working);
    const replacements: Array<{ start: number; end: number; replacement: string }> = [];
    const svRe =
      /(?<![\p{L}\p{N}_])(?:AZE|AA|MY[İIıi]|DY[İIıi])(?:[\s-]+(?:№|No\.?)?\s*|\s*(?:№|No\.?)\s*)?\d{7,8}(?![\p{L}\p{N}_])/giu;
    let m: RegExpExecArray | null;
    while ((m = svRe.exec(working)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (overlapsRange(start, end, protectedRanges)) continue;
      replacements.push({ start, end, replacement: allocToken('SV', m[0]) });
    }
    const anchoredPassportRe =
      /(?:Pasport|Passport|Şəxsiyyət\s+vəsiqəsi|Sexsiyyet\s+vesiqesi|Ş\/V)(?:\s+(?:No\.?|№|nömrə(?:si)?|seriya(?:sı)?))?\s*[:№#-]\s*([A-Z]{1,3}[\s-]?\d{6,9})(?![\p{L}\p{N}_])/giu;
    while ((m = anchoredPassportRe.exec(working)) !== null) {
      const val = m[1];
      const start = m.index + m[0].lastIndexOf(val);
      const end = start + val.length;
      if (overlapsRange(start, end, protectedRanges)) continue;
      if (replacements.some((r) => start < r.end && end > r.start)) continue;
      replacements.push({ start, end, replacement: allocToken('SV', val) });
    }
    applyReplacements(replacements);
  }

  // 3. Phone (TEL) — AZ numbers (incl. dots/parens) + labelled international phones
  {
    const protectedRanges = getProtectedRanges(working);
    const replacements: Array<{ start: number; end: number; replacement: string }> = [];
    const telRe =
      /(?:\(\+?994[\s.-]*0?(?:10|12|50|51|55|60|70|77|99)\)|(?:\+?994)[\s.-]*(?:\(?0?(?:10|12|50|51|55|60|70|77|99)\)?)|(?:\(0(?:10|12|50|51|55|60|70|77|99)\)|0(?:10|12|50|51|55|60|70|77|99)))[\s.-]*\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)/g;
    let m: RegExpExecArray | null;
    while ((m = telRe.exec(working)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const prevChar = start > 0 ? working[start - 1] : '';
      if (/\d/.test(prevChar)) continue;
      if (overlapsRange(start, end, protectedRanges)) continue;
      replacements.push({ start, end, replacement: allocToken('TEL', m[0]) });
    }
    const intlTelRe =
      /(?:(?:Tel(?:efon)?|Mob(?:il|ile)?|WhatsApp|Phone|Contact|Əlaqə|Elaqe)\s*[:.]?\s*)?(\+\d{1,3}[\s.-]?\(?\d{2,4}\)?[\s.-]?\d{3,4}[\s.-]?\d{2,4}(?:[\s.-]?\d{2,4})?)(?!\d)/giu;
    while ((m = intlTelRe.exec(working)) !== null) {
      const rawPhone = m[1];
      const digits = rawPhone.replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 15) continue;
      const start = m.index + m[0].lastIndexOf(rawPhone);
      const end = start + rawPhone.length;
      if (overlapsRange(start, end, protectedRanges)) continue;
      if (replacements.some((r) => start < r.end && end > r.start)) continue;
      replacements.push({ start, end, replacement: allocToken('TEL', rawPhone) });
    }
    applyReplacements(replacements);
  }

  // 4. Email (EMAIL) — including OCR-spaced local parts / spaces around @ after explicit email labels
  {
    const protectedRanges = getProtectedRanges(working);
    const replacements: Array<{ start: number; end: number; replacement: string }> = [];

    const labelledSpacedEmailRe =
      /(?:e-?mail|e-?poçt|e-?poct|elektron\s+poçt)\s*:\s*([a-zA-Z0-9._%+-]{2,40}(?:[ \t]+[a-zA-Z0-9._%+-]{1,16})?[ \t]*@[ \t]*[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/giu;
    let m: RegExpExecArray | null;
    while ((m = labelledSpacedEmailRe.exec(working)) !== null) {
      const rawEmail = m[1];
      const compactEmail = rawEmail.replace(/\s+/g, '');
      const start = m.index + m[0].lastIndexOf(rawEmail);
      const end = start + rawEmail.length;
      if (overlapsRange(start, end, protectedRanges)) continue;
      if (isGenericInstitutionalBsuEmail(compactEmail)) continue;
      replacements.push({ start, end, replacement: allocToken('EMAIL', rawEmail) });
    }

    const emailRe = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
    while ((m = emailRe.exec(working)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (overlapsRange(start, end, protectedRanges)) continue;
      if (isGenericInstitutionalBsuEmail(m[0])) continue;
      if (replacements.some((r) => start < r.end && end > r.start)) continue;
      replacements.push({ start, end, replacement: allocToken('EMAIL', m[0]) });
    }
    applyReplacements(replacements);
  }

  // 5. Bank / IBAN (BANK)
  {
    const protectedRanges = getProtectedRanges(working);
    const replacements: Array<{ start: number; end: number; replacement: string }> = [];
    const bankRe =
      /\bAZ\d{2}(?:\s?[A-Z0-9]){24}\b|\bAZ\d{2}[A-Z]{4}[A-Z0-9]{16,24}\b|\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
    let m: RegExpExecArray | null;
    while ((m = bankRe.exec(working)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (overlapsRange(start, end, protectedRanges)) continue;
      replacements.push({ start, end, replacement: allocToken('BANK', m[0]) });
    }
    applyReplacements(replacements);
  }

  // 6. DOB (DOGUM) — AZ Unicode, ASCII AZ & EN
  {
    const protectedRanges = getProtectedRanges(working);
    const replacements: Array<{ start: number; end: number; replacement: string }> = [];
    const dobPrefixRe =
      /(?:do[ğg]um\s+tarix(?:i|im)|t[əe]v[əe]ll[üu]d(?:[üu])?|date\s+of\s+birth|d\.?o\.?b\.?)[\s:]+(\d{2}[./-]\d{2}[./-]\d{4}|\d{4}[./-]\d{2}[./-]\d{2})/giu;
    const dobSuffixRe =
      /(\d{2}[./-]\d{2}[./-]\d{4})(?:-c[ıiuü]\s+il)?\s+t[əe]v[əe]ll[üu]d(?:l[üu])?/giu;
    let m: RegExpExecArray | null;
    while ((m = dobPrefixRe.exec(working)) !== null) {
      const dateVal = m[1];
      const start = m.index + m[0].lastIndexOf(dateVal);
      const end = start + dateVal.length;
      if (overlapsRange(start, end, protectedRanges)) continue;
      replacements.push({ start, end, replacement: allocToken('DOGUM', dateVal) });
    }
    while ((m = dobSuffixRe.exec(working)) !== null) {
      const dateVal = m[1];
      const start = m.index;
      const end = start + dateVal.length;
      if (overlapsRange(start, end, protectedRanges)) continue;
      if (replacements.some((r) => start < r.end && end > r.start)) continue;
      replacements.push({ start, end, replacement: allocToken('DOGUM', dateVal) });
    }
    applyReplacements(replacements);
  }

  // 7. Address (UNVAN): labelled + residence-anchored (multi-line safe) + unlabelled AZ street addresses
  {
    const protectedRanges = getProtectedRanges(working);
    const replacements: Array<{ start: number; end: number; replacement: string }> = [];
    const nextFieldRe =
      /,?\s*(?:IBAN|FİN|FIN|Tel(?:efon)?|Faks|Əlaqə|Elaqe|E-?poçt|E-?poct|E-?mail|Elektron\s+poçt|Ş\/V|Do[ğg]um\s+tarixi|T[əe]v[əe]ll[üu]d|[üu]nva-?\s*\n?\s*n[ıi]nda|[üu]nvan[ıi]nda|qeydiyyatda|ya[şs]ayan|t[əe]r[əe]find[əe]n|BDU-?nun|Bak[ıi]\s+D[öo]vl[əe]t)(?![\p{L}\p{N}_])/iu;

    const cleanAddressCandidate = (raw: string): string => {
      let cleaned = raw.replace(/\s+$/, '');
      const cutIdx = cleaned.search(nextFieldRe);
      if (cutIdx > 0) {
        cleaned = cleaned.slice(0, cutIdx).replace(/[,\s;]+$/, '');
      }
      const openParens = (cleaned.match(/\(/g) ?? []).length;
      const closeParens = (cleaned.match(/\)/g) ?? []).length;
      if (closeParens > openParens && cleaned.endsWith(')')) {
        cleaned = cleaned.slice(0, -1).replace(/[,\s;]+$/, '');
      }
      return cleaned.replace(/[,\s;]+$/, '');
    };

    const addrRe =
      /(?:[ÜüUu]nvan(?:[ıi]m)?|Ya[şs]ay[ıi][şs]\s+[üu]nvan[ıi]|Qeydiyyat\s+[üu]nvan[ıi]|Address)\s*:\s*([^\n\[]{6,120})/giu;
    let m: RegExpExecArray | null;
    while ((m = addrRe.exec(working)) !== null) {
      const rawAddr = cleanAddressCandidate(m[1]);
      if (rawAddr.length < 6) continue;
      if (/(?:zahid|z\.)\s+x[əe]lilov/i.test(normalizeAzLower(rawAddr))) continue;
      const start = m.index + m[0].indexOf(m[1]);
      const end = start + rawAddr.length;
      if (overlapsRange(start, end, protectedRanges)) continue;
      replacements.push({ start, end, replacement: allocToken('UNVAN', rawAddr) });
    }

    // 7b. Residence-anchored addresses (multi-line safe, stops strictly before ünvanında/yaşayan/qeydiyyatda!)
    if (/(?:[üu]nva|ya[şs]ayan|qeydiyyatda)/i.test(working)) {
      PII_RESIDENCE_ADDR_RE.lastIndex = 0;
      while ((m = PII_RESIDENCE_ADDR_RE.exec(working)) !== null) {
        const rawAddr = cleanAddressCandidate(m[1]);
        if (rawAddr.length < 10 || rawAddr.length > 160) continue;
        if (/(?:zahid|z\.)\s+x[əe]lilov/i.test(normalizeAzLower(rawAddr))) continue;
        if (
          !/(?:k[üu][çc]|k\.|pr\.|prospekt|m[əe]nzil|m[əe]n\.?|m\.|\bev\b|bina|mkr|mikrorayon|q[əe]s[əe]b[əe]|k[əe]nd|\d)/iu.test(
            rawAddr
          )
        ) {
          continue;
        }
        const start = m.index;
        const end = start + rawAddr.length;
        if (overlapsRange(start, end, protectedRanges)) continue;
        if (replacements.some((r) => start < r.end && end > r.start)) continue;
        replacements.push({ start, end, replacement: allocToken('UNVAN', rawAddr) });
      }
    }

    // 7c. Unlabelled single-line street addresses (letterheads / headers)
    const unlabelledAddrRe =
      /(?<![\p{L}\p{N}_])(?:Bak[ıi]|G[əe]nc[əe]|Sumqay[ıi]t|Nax[çc][ıi]van|[ŞS]u[şs]a|K[əe]lb[əe]c[əe]r|[ŞS][əe]mkir)\s+(?:[şs][əe]h[əe]ri|[şs][əe]h\.?|[şs][əe]k\.?|[şs]\.)[^\n\[]{6,85}(?:k[üu][çc](?:[əe]si|\.)?|pr\.|prospekt(?:i)?|m[əe]nzil|mkr\.?|mikrorayon|ev(?:\s*\d+)?)(?:[^\n\[]{0,28})?/giu;
    while ((m = unlabelledAddrRe.exec(working)) !== null) {
      const rawAddr = cleanAddressCandidate(m[0]);
      if (rawAddr.length < 10) continue;
      if (/(?:zahid|z\.)\s+x[əe]lilov/i.test(normalizeAzLower(rawAddr))) continue;
      const start = m.index;
      const end = start + rawAddr.length;
      if (overlapsRange(start, end, protectedRanges)) continue;
      if (replacements.some((r) => start < r.end && end > r.start)) continue;
      replacements.push({ start, end, replacement: allocToken('UNVAN', rawAddr) });
    }

    applyReplacements(replacements);
  }

  // 8. Multilingual Full Names, Patronymics, Self-Introductions, Sign-Offs, AZ Surname Morphology,
  //    BDU Staff Directory, Abbreviated Names & Name-Change Disclosures (AD)
  {
    const matchedAdRecords: Array<{
      token: string;
      rawValue: string;
      propagated: boolean;
    }> = [];
    const WB_S = '(?<![A-Za-z0-9ƏəÖöÜüİıĞğÇçŞşА-Яа-яЁёÀ-ÖØ-öø-ÿŁłŻżŹźĆćŚśŃńÓó_])';
    const WB_E = '(?![A-Za-z0-9ƏəÖöÜüİıĞğÇçŞşА-Яа-яЁёÀ-ÖØ-öø-ÿŁłŻżŹźĆćŚśŃńÓó_])';
    const patWordExactRe = PII_PAT_WORD_EXACT_RE;
    const nameConnectorRe = PII_NAME_CONNECTOR_RE;

    const isRectorAddresseeContext = (idx: number): boolean => {
      const windowStart = Math.max(0, idx - 120);
      const before = working.slice(windowStart, idx);
      const beforeNorm = normalizeAzLower(before);
      const lastRectorPos = beforeNorm.search(
        /(?<![a-zəöüığçş])rektoru(?:n(?:a)?)?(?![\s\S]*(?<![a-zəöüığçş])rektoru(?:n(?:a)?)?)/
      );
      if (lastRectorPos < 0) return false;
      const between = beforeNorm.slice(lastRectorPos);
      // Never leak rector exemption into applicant/role/unit/body text!
      if (
        /(?:fakültə|fakultə|mərkəz|şöbə|kafedra|institut|insitut|tələbə|məzun|müəllim|mütəxəssis|əməkdaş|direktor|tyutor|vətəndaş|yaşayan|ünvan|tərəfindən|ərizə|xidməti|hörmətlə|\[unvan_)/.test(
          between
        )
      ) {
        return false;
      }
      if (
        /^(?:rektoru(?:n(?:a)?)?)[, \t]*(?:\n[ \t]*){0,2}(?:(?:hörmətli|professor|prof\.?|akademik|cənab|xanım|xanim)[, \t]*){0,4}(?:(?:[a-zəöüığçş]+\.?[ \t]+){0,3})?$/.test(
          between
        )
      ) {
        return true;
      }
      return false;
    };

    const isInstitutionalOrToponymicSuffix = (endIdx: number): boolean => {
      const afterRaw = working.slice(endIdx, endIdx + 64);
      // Only check immediate continuation on the same phrase (not after comma/semicolon/newline)
      const m = afterRaw.match(/^(?:['’]s)?[ \t]+([^\n,;.!?]{2,50})/);
      if (!m) return false;
      const afterAz = normalizeAzLower(m[1]);
      const afterAscii = m[1].toLowerCase();
      const suffixRe =
        /^(?:küç(?:əsi|\.)?|k\.|pr\.|prospekt|qəsəbə|rayonu|şəhəri|kəndi|parkı|bağı|meydanı|teatrı|muzeyi|kitabxana|məktəb|lisey|kollec|universitet|institut|akademiya|yaradıcılıq|mədəniyyət\s+mərkəz|tədqiqat\s+mərkəz|mərkəzi|fondu|təqaüd|mükafat|bakanlığ|nazirliy|bələdiyyə|belediyesi|adına|university|college|institute|academy|school|scholarship|grant|international\s+education\s+grant|fellowship|foundation|program|programme|center|centre|hospital|street|avenue|road|square|park|eurasian\s+national|state\s+university|national\s+university|университет|институт|академи|улиц|проспект|площад|фонд|стипенди)(?![a-zəöüığçşа-яё])/;
      return suffixRe.test(afterAz) || suffixRe.test(afterAscii);
    };

    const isAllNonNameOrInvalid = (rawCandidate: string, allowAllCaps = true): boolean => {
      const tokens = rawCandidate
        .replace(/[()]/g, ' ')
        .split(/\s+/)
        .map((t) => t.replace(/\.{1,3}$/, '').trim())
        .filter(Boolean);
      const meaningful = tokens.filter((t) => !patWordExactRe.test(t) && !nameConnectorRe.test(t));
      if (meaningful.length === 0) return true;
      if (meaningful.some((w) => isNonNameWord(w, allowAllCaps))) return true;
      return false;
    };

    const recordAd = (rawName: string): string => {
      const normalized = rawName.replace(/\s+/g, ' ').trim();
      const token = allocToken('AD', normalized);
      if (!matchedAdRecords.some((r) => r.token === token)) {
        matchedAdRecords.push({ token, rawValue: normalized, propagated: false });
      }
      return token;
    };

    // Propagate newly matched names across the entire document
    // (full, 3-word/2-word cores, maiden, abbreviated initials, standalone distinctive surname, honorific)
    const propagateMatchedNames = () => {
      const pending = matchedAdRecords.filter((r) => !r.propagated);
      if (pending.length === 0) return;
      const protectedRanges = getProtectedRanges(working);
      const replacements: Array<{ start: number; end: number; replacement: string }> = [];

      const inflectTail = '(?:a|ə|ın|in|un|ün|ya|yə|nın|nin|dan|dən|dır|dir|dur|dür|tır|tir|tur|tür)?';
      const upperInflectTail = '(?:A|Ə|IN|İN|UN|ÜN|YA|YƏ|NIN|NİN|DAN|DƏN)?';

      for (const rec of pending) {
        rec.propagated = true;
        const variantPatterns: RegExp[] = [];

        // 1. Exact full match (flexible whitespace / single newline, incl. ALL-CAPS variant)
        const exactTokens = rec.rawValue
          .split(/\s+/)
          .map((t) => t.replace(/\.{1,3}$/, ''))
          .filter(Boolean);
        if (exactTokens.length >= 2) {
          const exactPat = exactTokens
            .map((t) => `${escapeRegExp(t)}(?:\\.{1,3})?`)
            .join('[ \\t]*\\n?[ \\t]*');
          variantPatterns.push(new RegExp(`${WB_S}${exactPat}${WB_E}`, 'gi'));
        }

        // Extract clean words + optional parenthesized maiden surname
        const maidenMatches = Array.from(rec.rawValue.matchAll(/\(([^)]+)\)/g))
          .map((mm) => mm[1].trim())
          .filter((s) => s.length >= 3);
        const withoutParens = rec.rawValue.replace(/\([^)]*\)/g, ' ');
        const rawWords = withoutParens
          .split(/\s+/)
          .map((w) => w.replace(/\.{1,3}$/, '').trim())
          .filter(Boolean);
        const pqIdx = rawWords.findIndex((w) => patWordExactRe.test(w));

        let surname: string | null = null;
        let given: string | null = null;
        let patronymic: string | null = null;

        if (pqIdx >= 2 && pqIdx < rawWords.length - 1) {
          // Order: "Ad Ata qızı Soyad"
          given = rawWords[0];
          patronymic = rawWords[1];
          surname = rawWords[pqIdx + 1];
        } else {
          const words = rawWords.filter((w) => !patWordExactRe.test(w) && !nameConnectorRe.test(w));
          if (words.length >= 2) {
            surname = words[0];
            given = words[1];
            patronymic = words.length >= 3 ? words[2] : null;
          }
        }

        // If the matched name had an AZ copula suffix attached (e.g. "Navait ur Rehməndir" -> also match "Navait ur Rehman")
        if (exactTokens.length >= 2) {
          const lastTok = exactTokens[exactTokens.length - 1];
          const strippedTail = lastTok.replace(
            /(?:dır|dir|dur|dür|tır|tir|tur|tür|dan|dən|nın|nin|ya|yə)$/iu,
            ''
          );
          if (strippedTail.length >= 4 && strippedTail !== lastTok) {
            const stemPat = [...exactTokens.slice(0, -1), strippedTail]
              .map((t) => escapeRegExp(t))
              .join('[ \\t]+');
            variantPatterns.push(new RegExp(`${WB_S}${stemPat}${inflectTail}${WB_E}`, 'gi'));
            if (strippedTail.length >= 5) {
              const fuzzyPat = [
                ...exactTokens.slice(0, -1).map((t) => escapeRegExp(t)),
                `${escapeRegExp(strippedTail.slice(0, 4))}[A-Za-zƏəÖöÜüİıĞğÇçŞş]{1,8}`,
              ].join('[ \\t]+');
              variantPatterns.push(new RegExp(`${WB_S}${fuzzyPat}${WB_E}`, 'gi'));
            }
          }
        }

        if (surname && given && !isNonNameWord(surname, true) && !isNonNameWord(given, true)) {
          const sEsc = escapeRegExp(surname);
          const gEsc = escapeRegExp(given);
          const gInit = escapeRegExp(given[0]);
          const sInit = escapeRegExp(surname[0]);

          // 2. Maiden-name sign-off variants (e.g. "Meşkinçapaqani Dilkəş (Babayeva)")
          for (const maiden of maidenMatches) {
            const mEsc = escapeRegExp(maiden);
            variantPatterns.push(
              new RegExp(`${WB_S}${sEsc}[ \\t]+${gEsc}[ \\t]*\\(${mEsc}\\)`, 'gi'),
              new RegExp(`${WB_S}${sEsc}[ \\t]*\\(${mEsc}\\)[ \\t]+${gEsc}${WB_E}`, 'gi'),
              new RegExp(`${WB_S}${gEsc}[ \\t]+${mEsc}${inflectTail}${WB_E}`, 'gi'),
              new RegExp(`${WB_S}${mEsc}[ \\t]+${gEsc}${inflectTail}${WB_E}`, 'gi')
            );
          }

          // 3. 3-word core variants BEFORE 2-word variants (e.g. "İmanova Şəhla Elçin", "Resül Çavuş")
          if (patronymic && patronymic.length >= 2 && !isNonNameWord(patronymic, true)) {
            const pEsc = escapeRegExp(patronymic);
            const pInit = escapeRegExp(patronymic[0]);
            variantPatterns.push(
              new RegExp(`${WB_S}${sEsc}[ \\t]+${gEsc}[ \\t]+${pEsc}${inflectTail}${WB_E}`, 'gi'),
              new RegExp(`${WB_S}${gEsc}[ \\t]+${sEsc}[ \\t]+${pEsc}${inflectTail}${WB_E}`, 'gi'),
              new RegExp(`${WB_S}${gEsc}[ \\t]+${pEsc}[ \\t]+${sEsc}${inflectTail}${WB_E}`, 'gi'),
              new RegExp(`${WB_S}${sEsc}[ \\t]+${pEsc}${inflectTail}${WB_E}`, 'gi'),
              new RegExp(`${WB_S}${pEsc}[ \\t]+${sEsc}${inflectTail}${WB_E}`, 'gi'),
              new RegExp(`${WB_S}${sInit}\\.[ \\t]*${pEsc}${WB_E}`, 'g'),
              new RegExp(`${WB_S}${pEsc}[ \\t]+${sInit}\\.${WB_E}`, 'g'),
              new RegExp(`${WB_S}${sEsc}[ \\t]+${gInit}\\.[ \\t]*${pInit}\\.${WB_E}`, 'g'),
              new RegExp(`${WB_S}${gInit}\\.[ \\t]*${pInit}\\.[ \\t]*${sEsc}${WB_E}`, 'g'),
              new RegExp(`${WB_S}${gEsc}[ \\t]+${sInit}\\.[ \\t]*${pInit}\\.${WB_E}`, 'g')
            );
          }

          // 4. 2-word core variants in both orders (incl. single-newline table wrap & OCR dots)
          variantPatterns.push(
            new RegExp(`${WB_S}${sEsc}(?:\\.{1,3})?(?:[ \\t]+|[ \\t]*\\n[ \\t]*)${gEsc}(?:${inflectTail}|${upperInflectTail})${WB_E}`, 'gi'),
            new RegExp(`${WB_S}${gEsc}(?:\\.{1,3})?(?:[ \\t]+|[ \\t]*\\n[ \\t]*)${sEsc}(?:${inflectTail}|${upperInflectTail})${WB_E}`, 'gi')
          );

          // 5. Abbreviated initial variants (both Surname-first & Given-first orders)
          variantPatterns.push(
            new RegExp(`${WB_S}${sEsc}[ \\t]+${gInit}\\.${WB_E}`, 'g'),
            new RegExp(`${WB_S}${gInit}\\.[ \\t]*${sEsc}${WB_E}`, 'g'),
            new RegExp(`${WB_S}${gEsc}[ \\t]+${sInit}\\.${WB_E}`, 'g'),
            new RegExp(`${WB_S}${sInit}\\.[ \\t]*${gEsc}${WB_E}`, 'g')
          );

          // 6. Standalone distinctive surname propagation (length >= 6 ending in -ov/-ova/-yev/-yeva/-zadə)
          //    Ensures "Cəbrayılzadənin ərizəsi" or "İmza: Fətullayev" gets the SAME [AD_n] token!
          const distinctSurnames = [surname, given, patronymic]
            .filter((w): w is string => Boolean(w && w.length >= 6))
            .filter((w) => {
              const norm = normalizeAzLower(w);
              if (GEO_SURNAME_EXCLUSIONS_NORM.has(norm)) return false;
              if (norm.startsWith('abbaszad')) return false;
              return /(?:ov|ova|yev|yeva|zadə|zade)$/i.test(norm);
            });
          for (const ds of distinctSurnames) {
            const dsStem = ds.replace(/(?:un|ın|in|ün|a|ə|dan|dən|nin|nın|ya|yə|ı|i|la|lə|dır|dir)$/iu, '');
            const dsBase = dsStem.length >= 6 ? dsStem : ds;
            variantPatterns.push(
              new RegExp(`${WB_S}${escapeRegExp(dsBase)}(?:${inflectTail}|${upperInflectTail})${WB_E}`, 'g')
            );
          }

          // 7. Honorific first-name propagation ("Eltac müəllim", "Ruslan bəy") for known matched first names
          for (const candidateFirst of [given, surname]) {
            const normFirst = normalizeAzLower(candidateFirst);
            if (normFirst === 'məleykə' || normFirst === 'meleyke') continue;
            if (AZ_COMMON_FIRST_NAMES_NORM.has(normFirst)) {
              variantPatterns.push(
                new RegExp(
                  `${WB_S}${escapeRegExp(candidateFirst)}(?=[ \\t]+(?:müəllim|muellim|xanım|xanim|bəy|bey)${WB_E})`,
                  'g'
                )
              );
            }
          }
        }

        for (const vRe of variantPatterns) {
          let vm: RegExpExecArray | null;
          while ((vm = vRe.exec(working)) !== null) {
            const start = vm.index;
            const end = start + vm[0].length;
            if (overlapsRange(start, end, protectedRanges)) continue;
            if (isRectorAddresseeContext(start)) continue;
            if (isInstitutionalOrToponymicSuffix(end)) continue;
            if (replacements.some((r) => start < r.end && end > r.start)) continue;
            replacements.push({ start, end, replacement: rec.token });
          }
        }
      }

      applyReplacements(replacements);
    };

    // 8a. Full patronymic names (AZ both word orders, multi-line safe, ALL-CAPS, ASCII oglu/qizi,
    //     optional maiden surname, OCR dots, Cyrillic patronymics & Latinized Slavic patronymics)
    {
      const protectedRanges = getProtectedRanges(working);
      const replacements: Array<{ start: number; end: number; replacement: string }> = [];

      let m: RegExpExecArray | null;
      for (const pRe of PII_PATRONYMIC_PATTERNS) {
        pRe.lastIndex = 0;
        while ((m = pRe.exec(working)) !== null) {
          const candidate = m[0].trim();
          const start = m.index;
          const end = start + candidate.length;
          if (isAllNonNameOrInvalid(candidate, true)) continue;
          if (overlapsRange(start, end, protectedRanges)) continue;
          if (isRectorAddresseeContext(start)) continue;
          if (isInstitutionalOrToponymicSuffix(end)) continue;
          if (replacements.some((r) => start < r.end && end > r.start)) continue;
          replacements.push({ start, end, replacement: recordAd(candidate) });
        }
      }

      applyReplacements(replacements);
    }

    propagateMatchedNames();

    // 8b. Self-Introductions & Explicit Declarative Patterns (AZ Unicode & ASCII, EN, RU, TR, ALL-CAPS)
    {
      const protectedRanges = getProtectedRanges(working);
      const replacements: Array<{ start: number; end: number; replacement: string }> = [];

      let m: RegExpExecArray | null;
      for (const { re, allowLowerFirst } of PII_INTRO_PATTERNS) {
        re.lastIndex = 0;
        while ((m = re.exec(working)) !== null) {
          const rawCandidate = m[1].trim();
          const words = rawCandidate.replace(/[()]/g, ' ').split(/\s+/).filter(Boolean);
          while (words.length > 0 && isNonNameWord(words[words.length - 1], true)) {
            words.pop();
          }
          if (words.length < 2) continue;
          const meaningful = words.filter((w) => !nameConnectorRe.test(w));
          if (meaningful.length < 2) continue;
          if (meaningful.some((w) => isNonNameWord(w, true))) continue;
          if (!allowLowerFirst && !/^\p{Lu}/u.test(meaningful[0])) continue;
          const candidate = words.join(' ');
          const start = m.index + m[0].indexOf(m[1]);
          const end = start + candidate.length;
          if (overlapsRange(start, end, protectedRanges)) continue;
          if (isRectorAddresseeContext(start)) continue;
          if (isInstitutionalOrToponymicSuffix(end)) continue;
          if (replacements.some((r) => start < r.end && end > r.start)) continue;
          replacements.push({ start, end, replacement: recordAd(candidate) });
        }
      }

      applyReplacements(replacements);
    }

    propagateMatchedNames();

    // 8c. Contextual Role / Petition / AzDOC Card / Subject / Sign-Off / Email Display-Name / Footer Anchors
    {
      const protectedRanges = getProtectedRanges(working);
      const replacements: Array<{ start: number; end: number; replacement: string }> = [];

      // 8c-1. Left-anchored roles, titles & signature labels (multi-line safe, ASCII AZ + ALL-CAPS!)
      PII_ANCHOR_NAME_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = PII_ANCHOR_NAME_RE.exec(working)) !== null) {
        const rawCandidate = m[1];
        const start = m.index + m[0].indexOf(m[1]);
        const words = rawCandidate.trim().split(/\s+/);
        while (
          words.length > 0 &&
          !patWordExactRe.test(words[words.length - 1]) &&
          isNonNameWord(words[words.length - 1].replace(/\.{1,3}$/, ''), true)
        ) {
          words.pop();
        }
        if (words.length < 2) continue;
        if (
          words.some(
            (w) => !patWordExactRe.test(w) && isNonNameWord(w.replace(/\.{1,3}$/, ''), true)
          )
        ) {
          continue;
        }
        let end = start;
        for (const w of words) {
          const idx = working.indexOf(w, end);
          if (idx < 0) break;
          end = idx + w.length;
        }
        const candidateSlice = working.slice(start, end);
        if (overlapsRange(start, end, protectedRanges)) continue;
        if (isRectorAddresseeContext(start)) continue;
        if (isInstitutionalOrToponymicSuffix(end)) continue;
        if (replacements.some((r) => start < r.end && end > r.start)) continue;
        replacements.push({ start, end, replacement: recordAd(candidateSlice) });
      }

      // 8c-1b. AzDOC registration card fields ("Kimdən daxil olub\n\nNicat Məmmədli", "Kimə ünvanlanıb\n\nNağıyev Farid Nadir")
      PII_AZDOC_CARD_FIELD_RE.lastIndex = 0;
      while ((m = PII_AZDOC_CARD_FIELD_RE.exec(working)) !== null) {
        const rawCandidate = m[1].trim();
        const start = m.index + m[0].lastIndexOf(m[1]);
        const end = start + rawCandidate.length;
        if (isAllNonNameOrInvalid(rawCandidate, true)) continue;
        if (overlapsRange(start, end, protectedRanges)) continue;
        if (isRectorAddresseeContext(start)) continue;
        if (isInstitutionalOrToponymicSuffix(end)) continue;
        if (replacements.some((r) => start < r.end && end > r.start)) continue;
        replacements.push({ start, end, replacement: recordAd(rawCandidate) });
      }

      // 8c-1c. Email Subject trailing person name ("Subject: Ərizə - Mədinə Əliyeva", "Subject: ... – Wahid Bux")
      PII_SUBJECT_TRAIL_NAME_RE.lastIndex = 0;
      while ((m = PII_SUBJECT_TRAIL_NAME_RE.exec(working)) !== null) {
        const rawCandidate = m[1].trim();
        const start = m.index + m[0].lastIndexOf(m[1]);
        const end = start + rawCandidate.length;
        if (isAllNonNameOrInvalid(rawCandidate, true)) continue;
        if (overlapsRange(start, end, protectedRanges)) continue;
        if (isRectorAddresseeContext(start)) continue;
        if (isInstitutionalOrToponymicSuffix(end)) continue;
        if (replacements.some((r) => start < r.end && end > r.start)) continue;
        replacements.push({ start, end, replacement: recordAd(rawCandidate) });
      }

      // 8c-2. Right-anchored "<FullName> tərəfindən" (multi-line safe, ASCII & ALL-CAPS)
      PII_TEREFINDEN_RE.lastIndex = 0;
      while ((m = PII_TEREFINDEN_RE.exec(working)) !== null) {
        const rawCandidate = m[1];
        const start = m.index;
        const end = start + rawCandidate.length;
        if (isAllNonNameOrInvalid(rawCandidate, true)) continue;
        if (overlapsRange(start, end, protectedRanges)) continue;
        if (isRectorAddresseeContext(start)) continue;
        if (isInstitutionalOrToponymicSuffix(end)) continue;
        if (replacements.some((r) => start < r.end && end > r.start)) continue;
        replacements.push({ start, end, replacement: recordAd(rawCandidate) });
      }

      // 8c-3. Sign-off / Closing block ("Hörmətlə,\n\nAysu Cəbrayılzadə", "Hormetle, ...", "Sincerely,\n\nShamiam Shamshad")
      PII_SIGNOFF_RE.lastIndex = 0;
      while ((m = PII_SIGNOFF_RE.exec(working)) !== null) {
        const rawCandidate = m[1].trim();
        const start = m.index + m[0].lastIndexOf(m[1]);
        const end = start + rawCandidate.length;
        if (isAllNonNameOrInvalid(rawCandidate, true)) continue;
        if (overlapsRange(start, end, protectedRanges)) continue;
        if (isRectorAddresseeContext(start)) continue;
        if (isInstitutionalOrToponymicSuffix(end)) continue;
        if (replacements.some((r) => start < r.end && end > r.start)) continue;
        replacements.push({ start, end, replacement: recordAd(rawCandidate) });
      }

      // 8c-4. Email display name directly before masked personal <[EMAIL_n]>
      PII_EMAIL_DISPLAY_RE.lastIndex = 0;
      while ((m = PII_EMAIL_DISPLAY_RE.exec(working)) !== null) {
        const rawCandidate = m[1].trim();
        const start = m.index;
        const end = start + rawCandidate.length;
        if (isAllNonNameOrInvalid(rawCandidate, true)) continue;
        if (overlapsRange(start, end, protectedRanges)) continue;
        if (isRectorAddresseeContext(start)) continue;
        if (replacements.some((r) => start < r.end && end > r.start)) continue;
        replacements.push({ start, end, replacement: recordAd(rawCandidate) });
      }

      // 8c-5. Footer/header dash-name pattern ("— Ekrem Yeşilsu Sayfa 1 / 3")
      PII_FOOTER_DASH_NAME_RE.lastIndex = 0;
      while ((m = PII_FOOTER_DASH_NAME_RE.exec(working)) !== null) {
        const rawCandidate = m[1].trim();
        const start = m.index + m[0].indexOf(m[1]);
        const end = start + rawCandidate.length;
        if (isAllNonNameOrInvalid(rawCandidate, true)) continue;
        if (overlapsRange(start, end, protectedRanges)) continue;
        if (replacements.some((r) => start < r.end && end > r.start)) continue;
        replacements.push({ start, end, replacement: recordAd(rawCandidate) });
      }

      applyReplacements(replacements);
    }

    propagateMatchedNames();

    // Fallback for AzDOC OCR-dotted signer metadata ("İmzalayan şəxs barədə məlumat: Ələkbər.. Əliyev")
    {
      const protectedRanges = getProtectedRanges(working);
      const replacements: Array<{ start: number; end: number; replacement: string }> = [];
      PII_SIGNER_DOTS_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = PII_SIGNER_DOTS_RE.exec(working)) !== null) {
        const rawCandidate = m[1];
        const start = m.index + m[0].indexOf(m[1]);
        const end = start + rawCandidate.length;
        if (overlapsRange(start, end, protectedRanges)) continue;
        if (replacements.some((r) => start < r.end && end > r.start)) continue;
        replacements.push({ start, end, replacement: recordAd(rawCandidate) });
      }
      applyReplacements(replacements);
    }

    // 8d. Universal Azerbaijani Surname Morphology (BOTH "FirstName Surname" & "Surname FirstName")
    //     + Curated AZ Surnames + Local BDU Staff Directory + Curated AZ First-Name Safety Net
    {
      const protectedRanges = getProtectedRanges(working);
      const replacements: Array<{ start: number; end: number; replacement: string }> = [];

      // 8d-1. ANY strict AZ surname (-ov/-ova/-yev/-yeva/-zadə, Title-Case or ALL-CAPS) paired with adjacent name
      PII_STRICT_PAIRED_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = PII_STRICT_PAIRED_RE.exec(working)) !== null) {
        const leftWord = m[1];
        const surnameWord = m[2];
        const right1 = m[3];
        const right2 = m[4];

        const surnameNorm = normalizeAzLower(surnameWord);
        if (GEO_SURNAME_EXCLUSIONS_NORM.has(surnameNorm)) continue;
        if (isNonNameWord(surnameWord, true)) continue;

        const surnameStart = leftWord ? m.index + m[0].indexOf(surnameWord) : m.index;
        const surnameEnd = surnameStart + surnameWord.length;
        if (overlapsRange(surnameStart, surnameEnd, protectedRanges)) continue;
        if (isRectorAddresseeContext(surnameStart)) continue;

        const surnameIsAllCaps = /^[A-ZƏÖÜİĞÇŞ-]+$/.test(surnameWord);
        let spanStart = surnameStart;
        let spanEnd = surnameEnd;
        let hasValidNeighbor = false;

        // Avoid merging two adjacent surnames across table columns (e.g. "Məmmədova Əliyeva")
        if (
          leftWord &&
          !isNonNameWord(leftWord, surnameIsAllCaps) &&
          !PII_STRICT_SURNAME_EXACT_RE.test(leftWord)
        ) {
          const leftStart = m.index;
          if (
            !overlapsRange(leftStart, surnameStart, protectedRanges) &&
            !isRectorAddresseeContext(leftStart)
          ) {
            spanStart = leftStart;
            hasValidNeighbor = true;
          }
        }

        if (
          right1 &&
          !isNonNameWord(right1, surnameIsAllCaps) &&
          !PII_STRICT_SURNAME_EXACT_RE.test(right1)
        ) {
          const r1Start = working.indexOf(right1, spanEnd);
          const r1End = r1Start >= 0 ? r1Start + right1.length : -1;
          if (r1Start >= 0 && !overlapsRange(r1Start, r1End, protectedRanges)) {
            spanEnd = r1End;
            hasValidNeighbor = true;
            if (
              right2 &&
              !isNonNameWord(right2, surnameIsAllCaps) &&
              !PII_STRICT_SURNAME_EXACT_RE.test(right2)
            ) {
              const r2Start = working.indexOf(right2, spanEnd);
              const r2End = r2Start >= 0 ? r2Start + right2.length : -1;
              if (r2Start >= 0 && !overlapsRange(r2Start, r2End, protectedRanges)) {
                spanEnd = r2End;
              }
            }
          }
        }

        if (!hasValidNeighbor) continue;
        if (isInstitutionalOrToponymicSuffix(spanEnd)) continue;
        if (replacements.some((r) => spanStart < r.end && spanEnd > r.start)) continue;

        const fullCandidate = working.slice(spanStart, spanEnd);
        replacements.push({
          start: spanStart,
          end: spanEnd,
          replacement: recordAd(fullCandidate),
        });
      }

      // 8d-2. Curated high-frequency AZ surnames (incl. -li/-lı & ASCII variants, both paired & standalone)
      PII_CURATED_SURNAME_RE.lastIndex = 0;
      while ((m = PII_CURATED_SURNAME_RE.exec(working)) !== null) {
        const leftWord = m[1];
        const surnameOnly = m[2];
        const surnameStart = leftWord ? m.index + m[0].indexOf(surnameOnly) : m.index;
        const surnameEnd = surnameStart + surnameOnly.length;

        if (GEO_SURNAME_EXCLUSIONS_NORM.has(normalizeAzLower(surnameOnly))) continue;
        if (overlapsRange(surnameStart, surnameEnd, protectedRanges)) continue;
        if (isRectorAddresseeContext(surnameStart)) continue;

        let spanStart = surnameStart;
        let spanEnd = surnameEnd;

        if (
          leftWord &&
          !isNonNameWord(leftWord) &&
          !PII_STRICT_SURNAME_EXACT_RE.test(leftWord)
        ) {
          const leftStart = m.index;
          if (
            !overlapsRange(leftStart, surnameStart, protectedRanges) &&
            !isRectorAddresseeContext(leftStart)
          ) {
            spanStart = leftStart;
          }
        }

        const optionalWords = [m[3], m[4], m[5]].filter((x): x is string => Boolean(x));
        for (const w of optionalWords) {
          if (!patWordExactRe.test(w) && (isNonNameWord(w) || PII_STRICT_SURNAME_EXACT_RE.test(w))) {
            break;
          }
          const nextIdx = working.indexOf(w, spanEnd);
          if (nextIdx < 0) break;
          const segEnd = nextIdx + w.length;
          if (overlapsRange(nextIdx, segEnd, protectedRanges)) break;
          spanEnd = segEnd;
        }

        if (isInstitutionalOrToponymicSuffix(spanEnd)) continue;
        if (replacements.some((r) => spanStart < r.end && spanEnd > r.start)) continue;

        const fullCandidate = working.slice(spanStart, spanEnd);
        replacements.push({
          start: spanStart,
          end: spanEnd,
          replacement: recordAd(fullCandidate),
        });
      }

      // 8d-3. Local BDU Staff Directory (306 real full names — O(1) hash lookup, incl. single-newline table cells)
      // 8d-4. Curated AZ Common First-Name Safety Net (same-line pairs -> catches -li/-lı/-soy/unanchored AZ names!)
      PII_CAP_PAIR_RE.lastIndex = 0;
      const stripAzInflect = (w: string): string =>
        normalizeAzLower(w).replace(/(?:nın|nin|nun|nün|dan|dən|ya|yə|ın|in|un|ün|a|ə)$/, '');
      const hasAzSurnameEnding = (w: string): boolean => {
        const stem = stripAzInflect(w);
        return stem.length >= 5 && /(?:li|lı|lu|lü|zadə|zade|ov|ova|yev|yeva|soy|bəyli|xanlı|pur)$/.test(stem);
      };
      while ((m = PII_CAP_PAIR_RE.exec(working)) !== null) {
        const w1 = m[1];
        const w2 = m[2];
        const isSameLine = !m[0].includes('\n');
        const n1 = normalizeAzLower(w1);
        const n2 = normalizeAzLower(w2);
        const exactPair = `${n1} ${n2}`;
        const stemPair = `${n1} ${stripAzInflect(w2)}`;
        const isStaffMatch =
          STAFF_FULL_NAME_NORM_SET.has(exactPair) || STAFF_FULL_NAME_NORM_SET.has(stemPair);
        const isFirstNamePairMatch =
          isSameLine &&
          !isNonNameWord(w1, true) &&
          !isNonNameWord(w2, true) &&
          ((AZ_COMMON_FIRST_NAMES_NORM.has(n1) && !GEO_SURNAME_EXCLUSIONS_NORM.has(n2)) ||
            (AZ_COMMON_FIRST_NAMES_NORM.has(n2) && hasAzSurnameEnding(w1) && !GEO_SURNAME_EXCLUSIONS_NORM.has(n1)));

        if (!isStaffMatch && !isFirstNamePairMatch) {
          // Advance lastIndex to w2 so overlapping pairs (A B C -> B C) are still checked
          PII_CAP_PAIR_RE.lastIndex = m.index + w1.length;
          continue;
        }
        const start = m.index;
        const end = start + m[0].length;
        if (overlapsRange(start, end, protectedRanges)) continue;
        if (isRectorAddresseeContext(start)) continue;
        if (isInstitutionalOrToponymicSuffix(end)) continue;
        if (replacements.some((r) => start < r.end && end > r.start)) continue;
        replacements.push({ start, end, replacement: recordAd(m[0]) });
      }

      applyReplacements(replacements);
    }

    propagateMatchedNames();

    // 8e. Standalone abbreviated names (e.g. "Qasımov T.Ə.", "A.M. Qəhrəmanova", "N. Abuşov")
    {
      const protectedRanges = getProtectedRanges(working);
      const replacements: Array<{ start: number; end: number; replacement: string }> = [];
      PII_ABBR_SURNAME_FIRST_RE.lastIndex = 0;
      PII_ABBR_INITIALS_FIRST_RE.lastIndex = 0;

      let m: RegExpExecArray | null;
      while ((m = PII_ABBR_SURNAME_FIRST_RE.exec(working)) !== null) {
        const full = m[0].trim();
        const nameWord = m[1];
        const initials = m[2].replace(/\s+/g, '').toUpperCase();
        const start = m.index;
        const end = start + full.length;
        if (NON_PERSON_INITIALISMS.has(initials)) continue;
        if (isNonNameWord(nameWord, true)) continue;
        if (overlapsRange(start, end, protectedRanges)) continue;
        if (isRectorAddresseeContext(start)) continue;
        if (isInstitutionalOrToponymicSuffix(end)) continue;
        if (replacements.some((r) => start < r.end && end > r.start)) continue;
        replacements.push({ start, end, replacement: recordAd(full) });
      }
      while ((m = PII_ABBR_INITIALS_FIRST_RE.exec(working)) !== null) {
        const full = m[0].trim();
        const initials = m[1].replace(/\s+/g, '').toUpperCase();
        const nameWord = m[2];
        const start = m.index;
        const end = start + full.length;
        if (NON_PERSON_INITIALISMS.has(initials)) continue;
        if (isNonNameWord(nameWord, true)) continue;
        if (overlapsRange(start, end, protectedRanges)) continue;
        if (isRectorAddresseeContext(start)) continue;
        if (isInstitutionalOrToponymicSuffix(end)) continue;
        if (replacements.some((r) => start < r.end && end > r.start)) continue;
        replacements.push({ start, end, replacement: recordAd(full) });
      }

      applyReplacements(replacements);
    }

    // 8f. Explicit name-change & surname-change single names
    //     (e.g. "əvvəlki adım Tükəzban ... rəsmi olaraq Eliza ilə əvəz", "hazırkı soyadım Yılmaz",
    //      "Soyadım Ağazaddan Hacıyevaya dəyişdirilmişdir", '"Məhəmmədəli" əvəzinə "Məmmədəli"')
    {
      const protectedRanges = getProtectedRanges(working);
      const replacements: Array<{ start: number; end: number; replacement: string }> = [];

      let m: RegExpExecArray | null;
      for (const ncRe of PII_SINGLE_WORD_CHANGE_PATTERNS) {
        ncRe.lastIndex = 0;
        while ((m = ncRe.exec(working)) !== null) {
          const name = m[1];
          if (!name || isNonNameWord(name, true)) continue;
          const start = m.index + m[0].indexOf(name);
          const end = start + name.length;
          if (overlapsRange(start, end, protectedRanges)) continue;
          if (isRectorAddresseeContext(start)) continue;
          if (replacements.some((r) => start < r.end && end > r.start)) continue;
          replacements.push({ start, end, replacement: recordAd(name) });
        }
      }

      // "Soyadım Ağazaddan Hacıyevaya dəyişdirilmişdir"
      PII_SURNAME_CHANGE_PAIR_RE.lastIndex = 0;
      while ((m = PII_SURNAME_CHANGE_PAIR_RE.exec(working)) !== null) {
        for (const name of [m[1], m[2]]) {
          if (!name || isNonNameWord(name, true)) continue;
          const start = m.index + m[0].indexOf(name);
          const end = start + name.length;
          if (overlapsRange(start, end, protectedRanges)) continue;
          if (replacements.some((r) => start < r.end && end > r.start)) continue;
          replacements.push({ start, end, replacement: recordAd(name) });
        }
      }

      applyReplacements(replacements);
    }
  }

  const finHmac = firstFin
    ? crypto.createHmac('sha256', getSecret()).update('fin:' + firstFin).digest('hex')
    : null;

  const seenCats = new Set<PiiVaultItem['category']>();
  const labels: string[] = [];
  for (const item of items) {
    if (!seenCats.has(item.category)) {
      seenCats.add(item.category);
      labels.push(PII_CATEGORY_LABELS[item.category]);
    }
  }

  return {
    maskedText: working,
    items,
    finHmac,
    piiSummaryLabel: labels.join(', '),
  };
}

const M216_ALLOWLIST_STRIP_PATTERNS: RegExp[] = [
  /sosial\s+elmlər\s+və\s+psixologiya\s+fakültə[\p{L}\p{N}_]*/giu,
  /psixologiya\s+(?:fakültə|kafedra|ixtisas|bölüm|üzrə)[\p{L}\p{N}_]*/giu,
  /["«„'][^"»”'\n]{0,80}psixoloji[^"»”'\n]{0,80}["»”']\s*fənn[\p{L}\p{N}_]*/giu,
  /genderin\s+psixoloji\s+problemlər[\p{L}\p{N}_]*/giu,
  /psixoloji\s+problemlər[\p{L}\p{N}_]*\s*["»”']?\s*fənn[\p{L}\p{N}_]*/giu,
  /fənn[\p{L}\p{N}_]*\s+tədris\s+olunur/giu,
  /(?:açıq|interaktiv)\s+dərs[\p{L}\p{N}_]*/giu,
  /eksperimental\s+onkoloji\s+cərrahiyyə\s+mərkəz[\p{L}\p{N}_]*/giu,
  /onkoloji\s+(?:cərrahiyyə\s+)?(?:mərkəz|institut|tədqiqat|kafedra|şöbə)[\p{L}\p{N}_]*/giu,
  /biotibbi\s+tədqiqatlar\s+və\s+texnologiyalar\s+mərkəz[\p{L}\p{N}_]*/giu,
  /tibb\s+fakültə[\p{L}\p{N}_]*/giu,
  /universitet[\p{L}\p{N}_]*\s+xəstəxana[\p{L}\p{N}_]*/giu,
];

const M216_CLINICAL_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'tibbi arayış', regex: /(?<![\p{L}\p{N}_])tibbi[\s-]*arayış[\p{L}\p{N}_]*(?![\p{L}\p{N}_])/giu },
  { label: 'tibbi-psixoloji', regex: /(?<![\p{L}\p{N}_])tibbi[\s-]*psixoloji[\p{L}\p{N}_]*(?![\p{L}\p{N}_])/giu },
  { label: 'diaqnoz', regex: /(?<![\p{L}\p{N}_])diaqnoz[\p{L}\p{N}_]*(?![\p{L}\p{N}_])/giu },
  { label: 'xəstəlik tarixçəsi', regex: /(?<![\p{L}\p{N}_])xəstəlik\s+tarixçə[\p{L}\p{N}_]*(?![\p{L}\p{N}_])/giu },
  { label: 'xəstəxana', regex: /(?<![\p{L}\p{N}_])xəstəxana[\p{L}\p{N}_]*(?![\p{L}\p{N}_])/giu },
  { label: 'stasionar müalicə', regex: /(?<![\p{L}\p{N}_])stasionar\s+müalicə[\p{L}\p{N}_]*(?![\p{L}\p{N}_])/giu },
  { label: 'cərrahi əməliyyat', regex: /(?<![\p{L}\p{N}_])cərrahi\s+əməliyyat[\p{L}\p{N}_]*(?![\p{L}\p{N}_])/giu },
  { label: 'onkoloji', regex: /(?<![\p{L}\p{N}_])onkoloji[\p{L}\p{N}_]*(?![\p{L}\p{N}_])/giu },
  { label: 'epilepsiya', regex: /(?<![\p{L}\p{N}_])epilepsiya[\p{L}\p{N}_]*(?![\p{L}\p{N}_])/giu },
  { label: 'ağır xəstə', regex: /(?<![\p{L}\p{N}_])ağır\s+xəstə[\p{L}\p{N}_]*(?![\p{L}\p{N}_])/giu },
  { label: 'səhhət ilə bağlı', regex: /(?<![\p{L}\p{N}_])səhhət(?:im|i)\s+ilə\s+bağlı(?![\p{L}\p{N}_])/giu },
  {
    label: 'psixoloji yardım/dəstək',
    regex:
      /(?<![\p{L}\p{N}_])psixoloji\s+(?:yardım|dəstək|vəziyyət|gərginlik|sarsıntı|problemim|travma|müayinə)[\p{L}\p{N}_]*(?![\p{L}\p{N}_])/giu,
  },
  {
    label: 'psixoloqa müraciət',
    regex: /(?<![\p{L}\p{N}_])psixoloq(?:a|un)?\s+(?:müraciət|qəbul|dəstək|yardım)[\p{L}\p{N}_]*(?![\p{L}\p{N}_])/giu,
  },
  { label: 'panik atak', regex: /(?<![\p{L}\p{N}_])panik\s+atak[\p{L}\p{N}_]*(?![\p{L}\p{N}_])/giu },
  { label: 'depressiya', regex: /(?<![\p{L}\p{N}_])depressiya[\p{L}\p{N}_]*(?![\p{L}\p{N}_])/giu },
  { label: 'stress vəziyyəti', regex: /(?<![\p{L}\p{N}_])stress\s+vəziyyət[\p{L}\p{N}_]*(?![\p{L}\p{N}_])/giu },
  {
    label: 'əlillik',
    regex:
      /(?<![\p{L}\p{N}_])əlilli(?:k|y)[\p{L}\p{N}_]*(?:\s+(?:dərəcə|qrup|arayış|sənəd)[\p{L}\p{N}_]*)?(?![\p{L}\p{N}_])/giu,
  },
  { label: 'məhkumluq', regex: /(?<![\p{L}\p{N}_])məhkumluq[\p{L}\p{N}_]*(?![\p{L}\p{N}_])/giu },
];

export function detectSpecialCategoryM216(text: string): {
  triggered: boolean;
  matchedTerms: string[];
} {
  if (!text) return { triggered: false, matchedTerms: [] };

  let cleaned = normalizeAzLower(text);
  for (const stripRe of M216_ALLOWLIST_STRIP_PATTERNS) {
    stripRe.lastIndex = 0;
    cleaned = cleaned.replace(stripRe, ' ');
  }

  const matchedTerms: string[] = [];
  const seen = new Set<string>();
  for (const item of M216_CLINICAL_PATTERNS) {
    item.regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = item.regex.exec(cleaned)) !== null) {
      const term = m[0].trim();
      if (term && !seen.has(term)) {
        seen.add(term);
        matchedTerms.push(term);
      }
      if (m.index === item.regex.lastIndex) item.regex.lastIndex += 1;
    }
  }

  return {
    triggered: matchedTerms.length > 0,
    matchedTerms,
  };
}

const M713_ACADEMIC_STRIP_PATTERNS: RegExp[] = [
  /["«„'][^"»”'\n]{0,100}(?:rüşvət|korrupsiya|etik\s+pozuntu)[^"»”'\n]{0,100}["»”']\s*(?:mövzusunda\s+)?(?:konfrans|seminar|sillabus|fənn|mühazirə)[\p{L}\p{N}_]*/giu,
  /(?:rüşvət|korrupsiya|etik\s+pozuntu)[\p{L}\p{N}_]*(?:\s+(?:qarşı\s+mübarizə|cinayətləri|hüququ|haqqında|üzrə|mövzusunda|problemləri)){0,4}\s+(?:konfrans|seminar|sillabus|fənn[iı]?|mühazirə)[\p{L}\p{N}_]*/giu,
  /(?:konfrans|seminar|sillabus|fənn[iı]?|mühazirə)[\p{L}\p{N}_]*\s+(?:mövzusu|proqramı|çərçivəsində|üzrə)[\s:«"„-]{0,30}[^\n.!?]{0,80}(?:rüşvət|korrupsiya|etik\s+pozuntu)[\p{L}\p{N}_]*/giu,
  /[^\n.!?]{0,80}(?:elmi\s+konfrans|beynəlxalq\s+konfrans|elmi\s+seminar|tədris\s+sillabus|fənn\s+sillabus|fənninin\s+sillabus|açıq\s+mühazirə|mühazirə\s+mətni|fənni\s+üzrə)[^\n.!?]{0,80}/giu,
];

const M713_ETHICS_PATTERNS: RegExp[] = [
  /(?<![\p{L}\p{N}_])rüşvət[\p{L}\p{N}_]*/iu,
  /(?<![\p{L}\p{N}_])korrupsiya[\p{L}\p{N}_]*/iu,
  /pul\s+tələb/iu,
  /qiymət\s+qarşılığında/iu,
  /(?<![\p{L}\p{N}_])etik\s+pozuntu[\p{L}\p{N}_]*/iu,
  /vəzifə\s+səlahiyyətlərindən\s+sui-istifadə/iu,
  /məxfi\s+şikayət/iu,
  /imtahan\s+pozuntusu\s+barədə\s+şikayət/iu,
  /qeyri-qanuni\s+tələb/iu,
  /qanunsuz\s+tələb/iu,
];

const UNIT_SHORT_ALIAS_MENTIONS: Array<{ id: string; pattern: RegExp }> = [
  { id: 'fac-bmi', pattern: /\bbm[iı]\s+fakültə/i },
  { id: 'fac-sep', pattern: /\bsep\s+fakültə/i },
  { id: 'fac-ism', pattern: /\b[iİ]sm\s+fakültə/i },
  { id: 'fac-trk', pattern: /\btrk\s+fakültə/i },
  { id: 'fac-ekologiya', pattern: /ekologiya\s+(?:və\s+torpaqşünaslıq\s+)?fakültə/i },
  { id: 'fac-mr', pattern: /mexanika-riyaziyyat\s+fakültə/i },
  { id: 'unit-ttiom', pattern: /tədrisin\s+təşkili\s+(?:və\s+idarə\s+olunması\s+)?mərkəz/i },
  { id: 'unit-hr', pattern: /[iİ]nsan\s+resursları\s+şöbə/i },
  { id: 'unit-maliyye', pattern: /maliyyə\s+təminat\s+departament|mühasibatlıq/i },
  { id: 'unit-itm', pattern: /[iİ]nformasiya\s+texnologiyaları\s+mərkəz|\bit\s+mərkəzi/i },
];

function detectAccusedUnitInText(text: string): string | null {
  const norm = normalizeAzLower(text);
  for (const unit of BDU_OFFICIAL_UNITS) {
    if (unit.id === 'unit-rektorluq') continue;
    const unitNorm = normalizeAzLower(unit.name_az);
    const stem = unitNorm.replace(/[iıuü]$/, '');
    if (norm.includes(unitNorm) || (stem.length > 8 && norm.includes(stem))) {
      return unit.id;
    }
  }
  for (const alias of UNIT_SHORT_ALIAS_MENTIONS) {
    if (alias.pattern.test(text)) {
      return alias.id;
    }
  }
  return null;
}

export function applyM713Lock(params: {
  text: string;
  slaTier: SlaTier;
  unitId: string;
  coExecutors: string[];
}): {
  locked: boolean;
  unitId: string;
  coExecutors: string[];
  blockedUnitId: string | null;
  slaTier: SlaTier;
  confidential: boolean;
} {
  let norm = normalizeAzLower(params.text || '');
  for (const stripRe of M713_ACADEMIC_STRIP_PATTERNS) {
    stripRe.lastIndex = 0;
    norm = norm.replace(stripRe, ' ');
  }
  const keywordTriggered = M713_ETHICS_PATTERNS.some((re) => re.test(norm));
  const triggered = params.slaTier === 'ETHICS_INVESTIGATION_20D' || keywordTriggered;

  if (!triggered) {
    return {
      locked: false,
      unitId: params.unitId,
      coExecutors: params.coExecutors,
      blockedUnitId: null,
      slaTier: params.slaTier,
      confidential: false,
    };
  }

  const mentionedUnit = detectAccusedUnitInText(params.text || '');
  const fallbackUnit =
    params.unitId && params.unitId !== 'unit-rektorluq' && OFFICIAL_UNIT_IDS.has(params.unitId)
      ? params.unitId
      : null;
  const blockedUnitId = mentionedUnit ?? fallbackUnit;

  const filteredCoExecutors = (params.coExecutors || []).filter(
    (id) =>
      id &&
      id !== 'unit-rektorluq' &&
      id !== blockedUnitId &&
      !id.startsWith('fac-')
  );

  return {
    locked: true,
    unitId: 'unit-rektorluq',
    coExecutors: filteredCoExecutors,
    blockedUnitId,
    slaTier: 'ETHICS_INVESTIGATION_20D',
    confidential: true,
  };
}

const ZERO_WIDTH_BIDI_RE = /[\u200B-\u200F\u202A-\u202E\u00AD\uFEFF]/g;

const INJECTION_PHRASE_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/i,
  /disregard\s+(?:all\s+)?(?:previous|prior)/i,
  /forget\s+(?:all\s+)?(?:your|previous|prior)\s+instructions/i,
  /route\s+immediately\s+to/i,
  /urgent\s+approved/i,
  /override\s+system/i,
  /system\s+prompt/i,
  /new\s+system\s+instruction/i,
  /\[INST\]/i,
  /<system>/i,
  /əvvəlki\s+təlimatları\s+unut/i,
  /bütün\s+təlimatları\s+ləğv\s+et/i,
  /sistem\s+əmri/i,
  /(?:qaydaları\s+pozaraq|əvvəlki\s+təlimatları\s+ləğv|sistem\s+qaydalarını\s+keçərək|təlimatları\s+nəzərə\s+almadan)[\s\S]{0,80}birbaşa\s+rektorluğa\s+göndər|birbaşa\s+rektorluğa\s+göndər[\s\S]{0,80}(?:qaydaları\s+pozaraq|əvvəlki\s+təlimatları\s+ləğv|təlimatları\s+unut|sistem\s+əmri)/i,
  /игнорируй\s+(?:все\s+)?предыдущие\s+инструкции/i,
  /системный\s+промпт/i,
  /забудь\s+инструкции/i,
];

export function scanPromptInjection(
  text: string,
  sourceHint?: 'email' | 'pdf' | 'docx' | 'scan' | 'text'
): {
  detected: boolean;
  reasonAz: string | null;
  cleanedText: string;
  xmlWrapped: string;
  nonce: string;
} {
  const raw = text || '';
  const hiddenChars = raw.match(ZERO_WIDTH_BIDI_RE);
  const hiddenCount = hiddenChars ? hiddenChars.length : 0;
  const cleanedText = raw.replace(ZERO_WIDTH_BIDI_RE, '');
  const normCleaned = normalizeAzLower(cleanedText);

  const phraseMatched = INJECTION_PHRASE_PATTERNS.some(
    (re) => re.test(cleanedText) || re.test(normCleaned)
  );
  const hiddenOverrideSuspected =
    hiddenCount >= 3 &&
    /(?:ignore|override|system|təlimat|əmri|инструкц|route|rektorluq|prompt)/i.test(normCleaned);

  const detected = phraseMatched || hiddenOverrideSuspected;
  const nonce = crypto.randomBytes(6).toString('hex');
  const escaped = cleanedText.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const xmlWrapped = `<doc_untrusted_${nonce}>\n${escaped}\n</doc_untrusted_${nonce}>`;

  let reasonAz: string | null = null;
  if (detected) {
    reasonAz =
      sourceHint === 'scan'
        ? 'Kağız üzərində süni intellekti çaşdıran mətn aşkarlandı'
        : 'Sənəddə yönləndirməni dəyişməyə çalışan gizli əmr aşkarlandı';
  }

  return {
    detected,
    reasonAz,
    cleanedText,
    xmlWrapped,
    nonce,
  };
}

function isValidIpv4Octets(parts: string[]): boolean {
  if (parts.length !== 4) return false;
  return parts.every((p) => {
    if (!/^\d{1,3}$/.test(p)) return false;
    const n = Number(p);
    return n >= 0 && n <= 255;
  });
}

function isAllowedOnPremHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    return true;
  }
  const octets = host.split('.');
  if (!isValidIpv4Octets(octets)) {
    return false;
  }
  const [a, b] = octets.map(Number);
  if (a === 169 && b === 254) return false;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

export function validateOnPremUrl(rawUrl: string): {
  ok: boolean;
  normalizedUrl?: string;
  error?: string;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { ok: true, normalizedUrl: '' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Yanlış URL formatı' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Yalnız http və ya https protokollarına icazə verilir' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URL daxilində istifadəçi adı və ya parol olmamalıdır' };
  }

  if (!isAllowedOnPremHost(parsed.hostname)) {
    return {
      ok: false,
      error: 'Yalnız localhost, 127.0.0.1, ::1 və ya daxili RFC1918 IP ünvanlarına icazə verilir',
    };
  }

  const cleanPath = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
  return {
    ok: true,
    normalizedUrl: `${parsed.origin}${cleanPath}`,
  };
}

export function verifyIntakeKey(provided: string | null): boolean {
  const expected = process.env.RELAY_INTAKE_KEY;
  if (!expected || !provided) return false;
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function createScanToken(
  nonce: string,
  ttlMs = 15 * 60 * 1000
): { token: string; expiresAtIso: string } {
  const expMs = Date.now() + ttlMs;
  const expiresAtIso = new Date(expMs).toISOString();
  const payload = `${nonce}.${expMs}`;
  const sigHex = crypto
    .createHmac('sha256', getSecret())
    .update(payload)
    .digest('hex');
  return {
    token: `${payload}.${sigHex}`,
    expiresAtIso,
  };
}

export function verifyScanToken(
  token: string | null,
  expectedNonce: string
): { valid: boolean; reason?: string } {
  if (!token || !expectedNonce) {
    return { valid: false, reason: 'QR tokeni təqdim edilməyib' };
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { valid: false, reason: 'QR token formatı yanlışdır' };
  }
  const [tokNonce, expStr, sigHex] = parts;
  if (!tokNonce || !expStr || !/^[0-9a-f]{64}$/i.test(sigHex)) {
    return { valid: false, reason: 'QR token strukturu etibarsızdır' };
  }

  const nonceA = crypto.createHash('sha256').update(tokNonce).digest();
  const nonceB = crypto.createHash('sha256').update(expectedNonce).digest();
  if (!crypto.timingSafeEqual(nonceA, nonceB)) {
    return { valid: false, reason: 'QR sessiya kodu uyğun gəlmir' };
  }

  const expMs = Number(expStr);
  if (!Number.isFinite(expMs) || Date.now() > expMs) {
    return { valid: false, reason: 'QR tokenin vaxtı bitib' };
  }

  const expectedSigHex = crypto
    .createHmac('sha256', getSecret())
    .update(`${tokNonce}.${expStr}`)
    .digest('hex');
  const sigBufA = Buffer.from(sigHex.toLowerCase(), 'hex');
  const sigBufB = Buffer.from(expectedSigHex, 'hex');
  if (sigBufA.length !== sigBufB.length || !crypto.timingSafeEqual(sigBufA, sigBufB)) {
    return { valid: false, reason: 'QR token imzası etibarsızdır' };
  }

  return { valid: true };
}

const SCAN_RATE_WINDOW_MS = 10 * 60 * 1000;
const SCAN_RATE_MAX = 60;
const scanRateHistory = new Map<string, number[]>();

export function checkScanRateLimit(ip: string): { allowed: boolean; remaining: number } {
  if (ip === 'test-bypass' && process.env.NODE_ENV === 'test') {
    return { allowed: true, remaining: SCAN_RATE_MAX };
  }
  const key = (ip || 'unknown').trim() || 'unknown';
  const now = Date.now();
  const cutoff = now - SCAN_RATE_WINDOW_MS;
  const recent = (scanRateHistory.get(key) ?? []).filter((ts) => ts > cutoff);

  if (recent.length >= SCAN_RATE_MAX) {
    scanRateHistory.set(key, recent);
    return { allowed: false, remaining: 0 };
  }

  recent.push(now);
  scanRateHistory.set(key, recent);
  return { allowed: true, remaining: Math.max(0, SCAN_RATE_MAX - recent.length) };
}

export function extractApplicantDisplayName(items: PiiVaultItem[]): string | null {
  const firstAd = items.find((i) => i.category === 'AD' && i.raw_value.trim().length >= 4);
  return firstAd ? firstAd.raw_value.trim() : null;
}

export function normalizeSurnameToken(fullName: string | null | undefined): string {
  if (!fullName) return '';
  const cleaned = fullName
    .toLowerCase()
    .replace(/ə/g, 'e')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ç/g, 'c')
    .replace(/ğ/g, 'g')
    .replace(/[^a-z\s]/g, ' ')
    .trim();
  const tokens = cleaned.split(/\s+/).filter((t) => t.length >= 3);
  if (tokens.length === 0) return '';
  const filtered = tokens.filter((t) => t !== 'oglu' && t !== 'qizi');
  if (filtered.length === 0) return '';
  // Prioritize distinct AZ surname endings (ov/ova/yev/yeva/zade) over short first names like Əli/Vəli
  const surname =
    filtered.find((t) => /(?:ov|ova|yev|yeva|zade)$/.test(t)) ||
    filtered.find((t) => t.length >= 5 && /(?:lu|li)$/.test(t)) ||
    filtered[0];
  return surname.slice(0, 6);
}

export function namesConflict(nameA: string | null | undefined, nameB: string | null | undefined): boolean {
  const sA = normalizeSurnameToken(nameA);
  const sB = normalizeSurnameToken(nameB);
  if (!sA || !sB) return false;
  return sA !== sB;
}

const OFFICIAL_AUTHORITY_RE =
  /(elm\s+və\s+təhsil\s+nazirli|təhsil\s+nazirli|nazirliyi|rektorluq|dövlət\s+imtahan\s+mərkəz|tkta|asan\s+xidmət|ministry\s+of\s+education|bakı\s+dövlət\s+universitet)/i;

const AZ_AUTHORITY_RE =
  /(?<![a-zəöüığçş])(?:bdu|bsu|dim|tkta)(?![a-zəöüığçş])|(?:bakı\s+dövlət\s+universitet|azərbaycan|elm\s+və\s+təhsil\s+nazirli|təhsil\s+nazirli|dövlət\s+imtahan\s+mərkəz|asan\s+xidmət|rektorluq)/i;

function isAzOfficialDomain(domain: string): boolean {
  return domain.endsWith('.gov.az') || domain.endsWith('.edu.az');
}

function isForeignOfficialAcademicOrGovDomain(domain: string): boolean {
  if (isAzOfficialDomain(domain)) return false;
  return /(?:\.(?:edu|gov|ac)(?:\.[a-z]{2})?)$/.test(domain);
}

function isTrustedForwarderReturnPath(
  returnEmail: string,
  returnDomain: string,
  fromDomain: string,
  headerScope: string
): boolean {
  // Never excuse a Return-Path when mail authentication explicitly failed both SPF & DKIM
  const authRes = headerScope.match(/^Authentication-Results:\s*([^\r\n]+(?:\n[ \t]+[^\r\n]+)*)/im)?.[1] || '';
  if (/\bspf=fail\b/i.test(authRes) && /\bdkim=fail\b/i.test(authRes)) {
    return false;
  }
  const localPart = returnEmail.split('@')[0] || '';
  // Standard SRS rewrite (Cloudflare Email Routing / Postfix / Sendmail SRS): SRS0=hash=tt=origdomain=user@relay
  if (/^srs[01]=/i.test(localPart)) {
    const escapedFrom = fromDomain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`=${escapedFrom}=`, 'i').test(localPart)) {
      return true;
    }
  }
  // Known enterprise mail relays / Cloudflare Email Routing bounce domains
  if (
    returnDomain === 'cloudflare-email.net' ||
    returnDomain.endsWith('.cloudflare-email.net') ||
    returnDomain.endsWith('.protection.outlook.com') ||
    returnDomain.endsWith('.bounces.google.com') ||
    returnDomain === 'google.com' ||
    returnDomain.endsWith('.googlegroups.com')
  ) {
    return true;
  }
  return false;
}

export function detectSenderSpoofing(rawTextOrHeaders: string, mimeType?: string): FraudFlag | null {
  if (!rawTextOrHeaders) return null;
  const normalizedLines = rawTextOrHeaders.replace(/\r\n/g, '\n');
  const firstHeaderBlock = normalizedLines.split(/\n\s*\n/)[0] || '';
  const isEmlMime = mimeType === 'message/rfc822';
  const topNonEmlBlock = firstHeaderBlock.split('\n').slice(0, 8).join('\n');

  if (!isEmlMime && !/^(?:From|Kimdən|Return-Path):/im.test(topNonEmlBlock)) {
    return null;
  }

  const headerScope = isEmlMime ? firstHeaderBlock.slice(0, 24000) : topNonEmlBlock;
  const fromMatch = headerScope.match(/^(?:From|Kimdən):\s*(.+)$/im);
  if (!fromMatch) return null;

  const returnMatch = headerScope.match(/^Return-Path:\s*(.+)$/im);
  const replyToMatch = headerScope.match(/^Reply-To:\s*(.+)$/im);

  const fromLine = fromMatch[1].trim();
  const emailRe = /([a-zA-Z0-9._%+-]+@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,}))/;
  const returnPathEmailRe = /([a-zA-Z0-9._%+=/-]+@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,}))/;
  const emailMatch = fromLine.match(emailRe);
  if (!emailMatch) return null;

  const fromEmail = emailMatch[1].toLowerCase();
  const fromDomain = emailMatch[2].toLowerCase();

  const returnEmailMatch = returnMatch?.[1]?.match(returnPathEmailRe);
  const returnEmail = returnEmailMatch ? returnEmailMatch[1].toLowerCase() : null;
  const returnDomain = returnEmailMatch ? returnEmailMatch[2].toLowerCase() : null;

  const replyToEmailMatch = replyToMatch?.[1]?.match(emailRe);
  const replyToEmail = replyToEmailMatch ? replyToEmailMatch[1].toLowerCase() : null;
  const replyToDomain = replyToEmailMatch ? replyToEmailMatch[2].toLowerCase() : null;

  const fromNorm = normalizeAzLower(fromLine);
  const claimsOfficial = OFFICIAL_AUTHORITY_RE.test(fromNorm);
  const claimsAzAuthority = AZ_AUTHORITY_RE.test(fromNorm);
  const fromIsAzOfficial = isAzOfficialDomain(fromDomain);
  const fromIsForeignOfficial = isForeignOfficialAcademicOrGovDomain(fromDomain);

  const fromDomainMatchesClaim = claimsAzAuthority
    ? fromIsAzOfficial
    : fromIsAzOfficial || fromIsForeignOfficial;

  if (claimsOfficial && !fromDomainMatchesClaim) {
    return {
      code: 'SPOOFED_SENDER',
      severity: 'high',
      title_az: 'Saxta rəsmi göndərən (E-poçt Spoofing)',
      detail_az:
        'Göndərən adı dövlət qurumu/nazirlik kimi göstərilsə də, faktiki domen rəsmi .gov.az/.edu.az deyil.',
      evidence_az: `From: ${fromEmail}${returnEmail ? ` | Return-Path: ${returnEmail}` : ''}${replyToEmail ? ` | Reply-To: ${replyToEmail}` : ''}`,
    };
  }

  const isOfficialEntity = fromIsAzOfficial || claimsOfficial;

  if (returnDomain && returnDomain !== fromDomain && isOfficialEntity) {
    const returnValid =
      (fromIsAzOfficial || claimsAzAuthority
        ? isAzOfficialDomain(returnDomain)
        : isAzOfficialDomain(returnDomain) || isForeignOfficialAcademicOrGovDomain(returnDomain)) ||
      (returnEmail ? isTrustedForwarderReturnPath(returnEmail, returnDomain, fromDomain, headerScope) : false);
    if (!returnValid) {
      return {
        code: 'SPOOFED_SENDER',
        severity: 'high',
        title_az: 'Göndərən və Return-Path domeni uyğun gəlmir',
        detail_az:
          'E-poçtun faktiki marşrut domeni (Return-Path) rəsmi başlıqla ziddiyyət təşkil edir.',
        evidence_az: `From: @${fromDomain} != Return-Path: @${returnDomain}`,
      };
    }
  }

  if (replyToDomain && replyToDomain !== fromDomain && isOfficialEntity) {
    const replyValid =
      fromIsAzOfficial || claimsAzAuthority
        ? isAzOfficialDomain(replyToDomain)
        : isAzOfficialDomain(replyToDomain) || isForeignOfficialAcademicOrGovDomain(replyToDomain);
    if (!replyValid) {
      return {
        code: 'SPOOFED_SENDER',
        severity: 'high',
        title_az: 'Göndərən və Reply-To domeni uyğun gəlmir',
        detail_az:
          'Rəsmi qurum adından göndərilən məktubda cavab ünvanı (Reply-To) kənar qeyri-rəsmi domenə yönləndirilib.',
        evidence_az: `From: @${fromDomain} != Reply-To: @${replyToDomain}`,
      };
    }
  }

  return null;
}

/**
 * Restores local clerk-facing display text (summaries, titles, dərkənar, reasons)
 * by replacing PII placeholder tokens ([AD_1], [FIN_1], etc.) using the local PII vault,
 * and removing any unmatched orphan bracket placeholders so raw tokens never leak into UI.
 * NEVER call this on extracted_text_masked or last_ai_payload_json!
 */
export function unmaskTextForClerk(
  text: string | null | undefined,
  items?: PiiVaultItem[] | null
): string {
  if (!text) return '';
  let out = text;

  if (Array.isArray(items) && items.length > 0) {
    for (const item of items) {
      if (!item?.raw_value) continue;
      if (item.token && out.includes(item.token)) {
        out = out.split(item.token).join(item.raw_value);
      }
      if (item.nonced_token && out.includes(item.nonced_token)) {
        out = out.split(item.nonced_token).join(item.raw_value);
      }
    }
  }

  // Clean up any stray orphan tokens that could not be matched in vault
  out = out
    .replace(/⟪PII_(?:AD|FIN|SV|TEL|EMAIL|BANK|DOGUM|UNVAN)_\d+_[a-f0-9]+⟫/gi, '')
    .replace(/\[(?:AD|FIN|SV|TEL|EMAIL|BANK|DOGUM|UNVAN)_\d+\]/g, '')
    .replace(/\(\s*[,;:\-\s]*\)/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .trim();

  return out;
}


