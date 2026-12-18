import type {
  ContractClauseItem,
  LeaseContractRecord,
  LeaseContractTemplate
} from '../types/propertyReceipt';

export const STANDARD_FURNISHED_INVENTORY_ITEMS: string[] = [
  'حجرة سفرة تحتوي على ترابيزة بـ ٤ أدراج وقرصة زجاجية ١٢ mm وعدد ٤ كراسي سفرة ودولاب زينة (باهيو)',
  '٢ ترابيزة زينة بكل منها ٣ أدراج',
  'بار أسود زجاجي بالمرايا',
  'طقم أنتريه كنبة و ٣ فوتيه لون بني طوبي وترابيزة زجاجية',
  '٢ ركنة خشبية للكنبة',
  'بار خشبي بالكريستال الداخلي المضاء وعليه تليفزيون ماركة سامسونج ورسيفر أسترا ١٠٠٠٠',
  'عدد ٢ سجادة بالريسبشن - ستارة - ساعة حائط',
  '٢ نجفة كل منها ٦ أبليك',
  'الريسبشن به جهاز تكييف شارب ٣ حصان',
  'مطبخ خشب كامل برتقالي اللون به شفاط وثلاجة يونيون إير ١٤ قدم حديثة',
  'بوتجاز ٤ عيون بالفرن ماركة يونيون تك حديث',
  'غسالة ١٤ بروجرام ٥ ك زانوسي مستعملة وسليمة ومجموعة من الأكواب والحلل والأطباق وأدوات للمطبخ',
  'غرفة النوم الرئيسية موديل الملكة فريدة (ماهوجني بني مشغولة شغل يدوي) تحتوي على سرير بالمرتبة - ٢ كومود - شيفونيرا عالية - دولاب كبير بمرايا كبيرة - مروحة سقف - تكييف يونيون إير ٢.٢٥ حصان - طبق إضاءة وستارة - ترابيزة تليفزيون - تليفزيون L.G ملون بالرسيفر ٣٢ بوصة',
  'غرفة النوم الثانية بها ٢ سرير (١ متر عرض × ٢ متر طول) - دولاب كبير - شيفونيرا كبيرة ٢ ضلفة و ٤ أدراج بالمرايا - ترابيزة صغيرة - طبق إضاءة - مروحة سقف وستارة',
  'عدد ٢ حمام: الأول رئيسي بالكابينة ماركة ديورافيت بالمرايا وشفاط',
  'الحمام الثاني الإضافي (للضيوف) به سخان غاز وأنبوبة بوتاجاز وشفاط بدون كابينة، والممر به سجادة مستعملة وطبق إضاءة',
  'عدد ١ مكنسة إل جي ٢٠٠٠ وات بالإضافة إلى مكواة ناشونال وميكروويف وايت بوينت'
];

export const CONTRACT_PLACEHOLDER_VARIABLES: { token: string; labelEN: string; labelAR: string }[] = [
  { token: '{{landlordName}}', labelEN: 'Landlord Name', labelAR: 'اسم المؤجر' },
  { token: '{{landlordNationalId}}', labelEN: 'Landlord National ID', labelAR: 'الرقم القومي للمؤجر' },
  { token: '{{landlordAddress}}', labelEN: 'Landlord ID Address', labelAR: 'عنوان المؤجر' },
  { token: '{{tenantName}}', labelEN: 'Tenant Name', labelAR: 'اسم المستأجر' },
  { token: '{{tenantNationalId}}', labelEN: 'Tenant National ID', labelAR: 'الرقم القومي للمستأجر' },
  { token: '{{tenantAddress}}', labelEN: 'Tenant ID Address', labelAR: 'عنوان المستأجر' },
  { token: '{{unitNumber}}', labelEN: 'Unit / Apt No.', labelAR: 'رقم الشقة' },
  { token: '{{floorNumber}}', labelEN: 'Floor', labelAR: 'الدور' },
  { token: '{{unitAddress}}', labelEN: 'Unit Address', labelAR: 'عنوان الوحدة' },
  { token: '{{usagePurpose}}', labelEN: 'Usage Purpose', labelAR: 'غرض الاستعمال' },
  { token: '{{leaseDuration}}', labelEN: 'Lease Duration', labelAR: 'مدة الإيجار' },
  { token: '{{startDate}}', labelEN: 'Start Date', labelAR: 'تاريخ البداية' },
  { token: '{{endDate}}', labelEN: 'End Date', labelAR: 'تاريخ النهاية' },
  { token: '{{monthlyRent}}', labelEN: 'Monthly Rent', labelAR: 'القيمة الإيجارية' },
  { token: '{{monthlyRentWords}}', labelEN: 'Rent in Words', labelAR: 'الأجرة بالحروف' },
  { token: '{{instapayPhone}}', labelEN: 'Instapay / Bank Phone', labelAR: 'رقم التحويل / إنستاباي' },
  { token: '{{securityDeposit}}', labelEN: 'Security Deposit', labelAR: 'مبلغ التأمين' },
  { token: '{{securityDepositWords}}', labelEN: 'Deposit in Words', labelAR: 'التأمين بالحروف' },
  { token: '{{terminationNoticePeriod}}', labelEN: 'Termination Notice', labelAR: 'مهلة الإخطار' },
  { token: '{{lateGracePeriod}}', labelEN: 'Late Grace Period', labelAR: 'مهلة التأخير' },
  { token: '{{inventoryList}}', labelEN: 'Unit Inventory List', labelAR: 'قائمة المنقولات' }
];

export function createDefaultContractClauses(): ContractClauseItem[] {
  return [
    {
      id: 'clause_1',
      order: 1,
      titleAR: 'البند الأول',
      titleEN: 'Leased Unit & Handover Condition',
      enabled: true,
      bodyAR:
        'قد أجر الطرف الأول إلى الطرف الثاني ما هو الشقة رقم ({{unitNumber}}) بالدور {{floorNumber}} {{unitAddress}} وذلك بقصد استعمالها {{usagePurpose}}.\nوقد قرر المؤجر بأن الشقة الجاري تأجيرها مستوفية جميع لوازمها من أبواب وشبابيك ومنقولات وسباكة وكهرباء وخلافه وقد أقر المستأجر بمعاينته للعين المذكورة وإنها خالية من أي خلل وموافق بسكناها.'
    },
    {
      id: 'clause_2',
      order: 2,
      titleAR: 'البند الثاني',
      titleEN: 'Lease Duration & Renewal',
      enabled: true,
      bodyAR:
        'إن مدة الإيجار هي {{leaseDuration}} تبدأ من {{startDate}} وتنتهي في {{endDate}} ولا يجوز تجديدها مرة أخرى إلا بعد موافقة الطرفين وبعقد جديد.'
    },
    {
      id: 'clause_3',
      order: 3,
      titleAR: 'البند الثالث',
      titleEN: 'Agreed Rent & Payment Channel',
      enabled: true,
      bodyAR:
        'الأجرة المتفق عليها هي مبلغ {{monthlyRent}} جنيه ({{monthlyRentWords}}) وقد تعهد وألتزم المستأجر بدفع الأجرة مقدماً ليد المالك أول كل شهر ويجوز للطرف الثاني دفع الأجرة عن طريق تطبيق إنستاباي أو تحويل بنكي على رقم الموبايل/ {{instapayPhone}} صحيح وسليم ويعتبر إيصال التحويل بمثابة إيصال سداد الأجرة.'
    },
    {
      id: 'clause_4',
      order: 4,
      titleAR: 'البند الرابع',
      titleEN: 'Security Deposit',
      enabled: true,
      bodyAR:
        'تقاضي الطرف الأول من الطرف الثاني مبلغ {{securityDeposit}} جنيه ({{securityDepositWords}}) كتأمين يرد في نهاية عقد الإيجار بشرط تسليم الشقة وجميع منقولاتها بحالة سليمة وجيدة بدون أي تلف وسداد جميع مقابل استخدام المرافق من كهرباء ومياه وغاز طبيعي.'
    },
    {
      id: 'clause_5',
      order: 5,
      titleAR: 'البند الخامس',
      titleEN: 'Early Termination Notice',
      enabled: true,
      bodyAR:
        'إذا رغب أحد المتعاقدين إنهاء العلاقة الإيجارية قبل نهاية المدة المتعاقد عليها وجب أن يعلن الطرف الآخر بخطاب مسجل مصحوب بعلم الوصول قبل إنتهاء مدة التعاقد بـ {{terminationNoticePeriod}}.'
    },
    {
      id: 'clause_6',
      order: 6,
      titleAR: 'البند السادس',
      titleEN: 'Late Rent & Automatic Rescission',
      enabled: true,
      bodyAR:
        'إذا تأخر المستأجر عن دفع الإيجار في المواعيد المحددة لمدة {{lateGracePeriod}} فللمالك الحق بأن يلزمه بدفع الأجرة والمصاريف ويفسخ العقد بدون الحصول على حكم قضائي بعد التنبيه عليه كتابة وقد قبل المستأجر هذه الشروط.'
    },
    {
      id: 'clause_7',
      order: 7,
      titleAR: 'البند السابع',
      titleEN: 'No Subleasing or Structural Changes',
      enabled: true,
      bodyAR:
        'لا يجوز للمستأجر أن يؤجر العين المذكورة أو جزء منها من الباطن أو يتنازل عنها للغير عن أي مدة كانت أو إحداث تغيير للعين المؤجرة بدون إذن المؤجر كتابة وإذا خالف فللمؤجر الحق في أن يفسخ العقد ويلزمه بالعطل والأضرار والمصاريف التي تحدث.'
    },
    {
      id: 'clause_8',
      order: 8,
      titleAR: 'البند الثامن',
      titleEN: 'Proper Care & Preservation',
      enabled: true,
      bodyAR:
        'يلتزم المستأجر بإستعمال العين المؤجرة له وفقاً للبنود المتفق عليها بالعقد وأن يحافظ عليها ويراعيها كما يراعي الإنسان ماله الخاص وإذا خالف ذلك يحق للمالك أن يفسخ العقد ويلزمه بالعطل والأضرار والمصاريف.'
    },
    {
      id: 'clause_9',
      order: 9,
      titleAR: 'البند التاسع',
      titleEN: 'Tenant Decor & Improvements',
      enabled: true,
      bodyAR:
        'جميع ما ينفقه المستأجر بعد إستلام العين المؤجرة من دهانات أو لصق ورق أو ديكور وخلافه لا يلزم المالك بشئ منه ولا يحق للمستأجر أن يطلب قيمتها عند خروجه منها بل يكون متبرعاً بها للمالك.'
    },
    {
      id: 'clause_10',
      order: 10,
      titleAR: 'البند العاشر',
      titleEN: 'Routine Lease Maintenance',
      enabled: true,
      bodyAR:
        'يلتزم المستأجر بعمل الترميمات التأجيرية للعين المؤجرة مثل إصلاح البلاط أو الأبواب والنوافذ والمفاتيح ودهان الحوائط وذلك طوال مدة الإيجار.'
    },
    {
      id: 'clause_11',
      order: 11,
      titleAR: 'البند الحادي عشر',
      titleEN: 'Landlord Lien on Movables',
      enabled: true,
      bodyAR:
        'جميع ما يملكه المستأجر من أثاثات ومنقولات وبضائع وخلافه بالعين المؤجرة يحق للمالك الحجز عليها في حالة التأخير عن دفع الأجرة وإستيفاء حقه منها.'
    },
    {
      id: 'clause_12',
      order: 12,
      titleAR: 'البند الثاني عشر',
      titleEN: 'Apartment Furnishings & Inventory List',
      enabled: true,
      bodyAR:
        'قائمة منقولات الشقة:\nيقر الطرف الثاني المستأجر بأنه قد أستلم من الطرف الأول قائمة المنقولات الآتي بيانها على سبيل الأمانة ويلتزم بردها في نهاية مدة عقد الإيجار بحالة جيدة وسليمة بدون أي تلفيات ويلتزم في حالة عدم ردها كما هي بإحضار مثلها جديدة أو بدفع قيمتها السوقية كأنها جديدة. وقائمة المنقولات هي كالآتي:\n{{inventoryList}}'
    },
    {
      id: 'clause_13',
      order: 13,
      titleAR: 'البند الثالث عشر',
      titleEN: 'Return of Property Condition',
      enabled: true,
      bodyAR:
        'يلتزم المستأجر برد العين المؤجرة للمالك في حالة إنتهاء مدة التعاقد وذلك بالحالة التي كانت عليها وقت التسليم ويتحمل كافة النفقات إذا حدث للعين تلف أو هلاك يرجع إلى خطأ المستأجر.'
    },
    {
      id: 'clause_14',
      order: 14,
      titleAR: 'البند الرابع عشر',
      titleEN: 'Breach of Conduct & Eviction',
      enabled: true,
      bodyAR:
        'إذا حدث أمر مخل بالعين المؤجرة فللمالك الحق في إخراج الساكن من العين بمجرد التنبيه عليه شفوياً ويحق له فسخ العقد وطلب التعويض المناسب.'
    },
    {
      id: 'clause_15',
      order: 15,
      titleAR: 'البند الخامس عشر',
      titleEN: 'Building Maintenance & Utilities',
      enabled: true,
      bodyAR:
        'يلتزم المستأجر بدفع مبلغ صيانة العقار وقيمة فواتير المياه والكهرباء والغاز.'
    },
    {
      id: 'clause_16',
      order: 16,
      titleAR: 'البند السادس عشر',
      titleEN: 'Competent Jurisdiction',
      enabled: true,
      bodyAR:
        'تختص المحاكم المختصة بالنظر فيما ينشأ من منازعات أو خلافة حول بنود العقد.'
    },
    {
      id: 'clause_17',
      order: 17,
      titleAR: 'البند السابع عشر',
      titleEN: 'Duplicate Counterparts',
      enabled: true,
      bodyAR:
        'وقد تحرر هذا العقد من نسختين بيد كل من الطرفين نسخة للعمل بموجبها.'
    }
  ];
}

export function createDefaultContractTemplate(): LeaseContractTemplate {
  return {
    headerTitleAR: 'عقد إيجار',
    headerSubtitleAR: 'شقة سكنية مفروشة',
    legalNoticeAR: 'مذيل بالصيغة التنفيذية',
    lawReferenceAR: 'طبقا لأحكام القانون رقم ٣٧ لسنة ٢٠٠٧',
    defaultNotaryOffice: '',
    defaultNotaryOfficial: 'موثق العقود بالمكتب المذكور.',
    preambleAR: 'وبعد أن أقر الطرفان بأهليتهما للتصرف والتعاقد اتفقا فيما بينهما على ما يلي:',
    terminationNoticePeriod: 'شهر',
    lateGracePeriod: 'أسبوع',
    clauses: createDefaultContractClauses(),
    updatedAt: new Date().toISOString()
  };
}

export function numberToArabicWords(value: number, currencyLabel: string = 'جنيه'): string {
  const num = Math.floor(Math.max(0, Number(value) || 0));
  if (num === 0) return `صفر ${currencyLabel}`;

  const ones = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
  const teens = [
    'عشرة',
    'أحد عشر',
    'اثنا عشر',
    'ثلاثة عشر',
    'أربعة عشر',
    'خمسة عشر',
    'ستة عشر',
    'سبعة عشر',
    'ثمانية عشر',
    'تسعة عشر'
  ];
  const tens = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
  const hundreds = [
    '',
    'مائة',
    'مائتان',
    'ثلاثمائة',
    'أربعمائة',
    'خمسمائة',
    'ستمائة',
    'سبعمائة',
    'ثمانمائة',
    'تسعمائة'
  ];

  const convertBelow1000 = (n: number): string => {
    const parts: string[] = [];
    const h = Math.floor(n / 100);
    const rem = n % 100;
    if (h > 0) parts.push(hundreds[h]);
    if (rem > 0) {
      if (rem < 10) {
        parts.push(ones[rem]);
      } else if (rem < 20) {
        parts.push(teens[rem - 10]);
      } else {
        const t = Math.floor(rem / 10);
        const o = rem % 10;
        if (o > 0) parts.push(`${ones[o]} و${tens[t]}`);
        else parts.push(tens[t]);
      }
    }
    return parts.join(' و');
  };

  const segments: string[] = [];
  const millions = Math.floor(num / 1_000_000);
  const thousands = Math.floor((num % 1_000_000) / 1000);
  const remainder = num % 1000;

  if (millions > 0) {
    if (millions === 1) segments.push('مليون');
    else if (millions === 2) segments.push('مليونان');
    else if (millions >= 3 && millions <= 10) segments.push(`${convertBelow1000(millions)} ملايين`);
    else segments.push(`${convertBelow1000(millions)} مليون`);
  }

  if (thousands > 0) {
    if (thousands === 1) segments.push('ألف');
    else if (thousands === 2) segments.push('ألفان');
    else if (thousands >= 3 && thousands <= 10) segments.push(`${convertBelow1000(thousands)} آلاف`);
    else segments.push(`${convertBelow1000(thousands)} ألف`);
  }

  if (remainder > 0) {
    segments.push(convertBelow1000(remainder));
  }

  return `${segments.join(' و')} ${currencyLabel}`.trim();
}

export function getArabicWeekday(dateStr: string): string {
  const days = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const parsed = dateStr ? new Date(`${dateStr}T12:00:00`) : new Date();
  if (Number.isNaN(parsed.getTime())) return 'الأحد';
  return days[parsed.getDay()];
}

export function computeLeaseDurationAR(startDate: string, endDate: string): string {
  if (!startDate || !endDate) return 'سنة واحدة';
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    return 'سنة واحدة';
  }
  const diffDays = Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  const approxMonths = Math.max(1, Math.round(diffDays / 30.4375));
  if (approxMonths === 12) return 'سنة واحدة';
  if (approxMonths === 24) return 'سنتان';
  if (approxMonths % 12 === 0) return `${approxMonths / 12} سنوات`;
  if (approxMonths === 1) return 'شهر واحد';
  if (approxMonths === 2) return 'شهران';
  if (approxMonths <= 10) return `${approxMonths} أشهر`;
  return `${approxMonths} شهراً`;
}

export function interpolateContractBody(
  templateText: string,
  contract: Pick<
    LeaseContractRecord,
    | 'landlordSnapshot'
    | 'tenantSnapshot'
    | 'tenantSnapshots'
    | 'unitSnapshot'
    | 'startDate'
    | 'endDate'
    | 'leaseDuration'
    | 'terminationNoticePeriod'
    | 'lateGracePeriod'
    | 'inventoryItems'
  >
): string {
  const inventoryBlock =
    contract.inventoryItems && contract.inventoryItems.length > 0
      ? contract.inventoryItems.map(item => `• ${item}`).join('\n')
      : '• لا يوجد منقولات مرفقة (وحدة بدون فرش أو قائمة منقولات منفصلة).';

  const allTenants =
    Array.isArray(contract.tenantSnapshots) && contract.tenantSnapshots.length > 0
      ? contract.tenantSnapshots.filter(t => t && (t.nameAR || t.nationalId || t.phone))
      : [contract.tenantSnapshot];
  const effectiveTenants = allTenants.length > 0 ? allTenants : [contract.tenantSnapshot];

  const joinedNames = effectiveTenants.map(t => t.nameAR).filter(Boolean).join(' و ') || '—';
  const joinedIds = effectiveTenants.map(t => t.nationalId).filter(Boolean).join(' / ') || '—';
  const joinedAddresses = effectiveTenants.map(t => t.addressAR).filter(Boolean).join(' / ') || '—';
  const joinedPhones = effectiveTenants.map(t => t.phone).filter(Boolean).join(' / ') || '—';

  const replacements: Record<string, string> = {
    '{{landlordName}}': contract.landlordSnapshot.nameAR || '—',
    '{{landlordNationalId}}': contract.landlordSnapshot.nationalId || '—',
    '{{landlordAddress}}': contract.landlordSnapshot.addressAR || '—',
    '{{landlordNationality}}': contract.landlordSnapshot.nationalityAR || 'مصري الجنسية',
    '{{landlordReligion}}': contract.landlordSnapshot.religionAR || '',
    '{{tenantName}}': joinedNames,
    '{{tenantNationalId}}': joinedIds,
    '{{tenantIdIssuePlace}}': contract.tenantSnapshot.idIssuePlace || '',
    '{{tenantAddress}}': joinedAddresses,
    '{{tenantPhone}}': joinedPhones,
    '{{tenantNationality}}': contract.tenantSnapshot.nationalityAR || 'مصري الجنسية',
    '{{tenantReligion}}': contract.tenantSnapshot.religionAR || '',
    '{{unitNumber}}': contract.unitSnapshot.unitNumber || contract.unitSnapshot.unitCode || '—',
    '{{floorNumber}}': contract.unitSnapshot.floorNumber || 'الأول',
    '{{unitAddress}}': contract.unitSnapshot.addressAR || '—',
    '{{usagePurpose}}': contract.unitSnapshot.usagePurposeAR || 'كسكن عائلي',
    '{{leaseDuration}}': contract.leaseDuration || 'سنة واحدة',
    '{{startDate}}': contract.startDate || '—',
    '{{endDate}}': contract.endDate || '—',
    '{{monthlyRent}}': Number(contract.unitSnapshot.monthlyRent || 0).toLocaleString('en-US'),
    '{{monthlyRentWords}}':
      contract.unitSnapshot.monthlyRentWords ||
      numberToArabicWords(contract.unitSnapshot.monthlyRent || 0, 'جنيه'),
    '{{instapayPhone}}':
      contract.landlordSnapshot.instapayPhone || contract.landlordSnapshot.phone || '—',
    '{{securityDeposit}}': Number(contract.unitSnapshot.securityDeposit || 0).toLocaleString('en-US'),
    '{{securityDepositWords}}':
      contract.unitSnapshot.securityDepositWords ||
      numberToArabicWords(contract.unitSnapshot.securityDeposit || 0, 'جنيه'),
    '{{terminationNoticePeriod}}': contract.terminationNoticePeriod || 'شهر',
    '{{lateGracePeriod}}': contract.lateGracePeriod || 'أسبوع',
    '{{inventoryList}}': inventoryBlock
  };

  let out = String(templateText || '');
  for (const [token, val] of Object.entries(replacements)) {
    out = out.split(token).join(val);
  }
  return out;
}
