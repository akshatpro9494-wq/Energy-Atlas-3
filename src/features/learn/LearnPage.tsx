import React, { useState } from 'react';
import { ArrowRight, ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { ATLAS_EASE } from '../../components/MotionPrimitives';
import { useLanguage } from '../../context/LanguageContext';
import type { AiConceptId, AppRoute } from '../../types/energy';
import { AiAssistantPanel } from '../actions/AiAssistantPanel';
import { LearnInteractiveDemo } from './LearnInteractiveDemos';

interface LearnPageProps {
  onNavigate: (route: AppRoute) => void;
}

interface LessonTopic {
  id: AiConceptId;
  eyebrowEn: string;
  eyebrowHi: string;
  titleEn: string;
  titleHi: string;
  summaryEn: string;
  summaryHi: string;
  formula?: string;
  exampleEn: string;
  exampleHi: string;
  pointsEn: string[];
  pointsHi: string[];
  ctaRoute?: AppRoute;
  ctaLabelEn?: string;
  ctaLabelHi?: string;
}

const TOPICS: LessonTopic[] = [
  {
    id: 'watts-vs-kwh',
    eyebrowEn: '01 · Basics',
    eyebrowHi: '01 · मूल बातें',
    titleEn: 'Watts (power) vs. kilowatt-hours (energy)',
    titleHi: 'वाट (शक्ति) बनाम किलोवाट-घंटा (ऊर्जा)',
    summaryEn:
      'Watts tell you how fast an appliance draws electricity right now. Kilowatt-hours (kWh, called “units” on Indian utility bills) measure total electricity used over time.',
    summaryHi:
      'वाट बताता है कि कोई उपकरण अभी कितनी तेजी से बिजली खींच रहा है। किलोवाट-घंटा (kWh, जिसे बिजली बिल पर "यूनिट" कहते हैं) समय के साथ कुल उपयोग की गई बिजली को मापता है।',
    formula: 'kWh = (Quantity × Watts × Hours/day × Days × Duty cycle) ÷ 1,000',
    exampleEn:
      'Reference classroom check: 40 ceiling fans × 60 W × 8 h/day × 22 days ÷ 1,000 = 422.4 kWh/month. Turning them off for 1.5 h/day saves 79.2 kWh (18.75%, or ₹554.40 at ₹7/kWh).',
    exampleHi:
      'उदाहरण: 40 कक्षा पंखे × 60 W × 8 घंटे/दिन × 22 दिन ÷ 1,000 = 422.4 kWh/माह। रोज़ 1.5 घंटे बंद रखने से 79.2 kWh (18.75%, या ₹7/kWh पर ₹554.40) की अनुमानित बचत होती है।',
    pointsEn: [
      'A 1,000 W appliance running for 1 hour consumes 1 kWh (1 unit).',
      'Thermostat appliances like ACs and refrigerators cycle their compressors — duty cycle captures the fraction of active time the compressor actually draws full wattage.',
      'Standby draw occurs when electronics stay powered by a remote or wall plug after active use ends.',
    ],
    pointsHi: [
      '1,000 W का उपकरण 1 घंटे चलने पर 1 kWh (1 यूनिट) बिजली खर्च करता है।',
      'AC और फ्रिज जैसे थर्मोस्टैट उपकरण लगातार पूरी शक्ति नहीं लेते — ड्यूटी साइकिल बताता है कि कंप्रेसर सक्रिय समय के कितने हिस्से में चलता है।',
      'रिमोट से बंद करने पर भी कई उपकरण वॉल स्विच चालू रहने पर स्टैंडबाय बिजली खर्च करते हैं।',
    ],
    ctaRoute: 'auditor',
    ctaLabelEn: 'Try it in Virtual auditor',
    ctaLabelHi: 'वर्चुअल ऑडिटर में आज़माएं',
  },
  {
    id: 'reading-bills',
    eyebrowEn: '02 · Utility bills',
    eyebrowHi: '02 · बिजली बिल',
    titleEn: 'Reading billing periods and daily normalization',
    titleHi: 'बिलिंग अवधि और दैनिक सामान्यीकरण (Normalization)',
    summaryEn:
      'Electricity bills rarely cover the exact same number of days. Comparing a 34-day bill directly to a 28-day bill can look like a 21% spike even when daily habits did not change.',
    summaryHi:
      'बिजली बिल हमेशा समान दिनों के नहीं होते। 34-दिन के बिल की सीधी तुलना 28-दिन के बिल से करने पर दैनिक आदतें समान होने पर भी 21% अधिक खपत दिख सकती है।',
    formula: 'Average daily use (kWh/day) = Period kWh ÷ Inclusive billing days',
    exampleEn:
      'If June (30 days) uses 300 kWh (10.0 kWh/day) and July (31 days) uses 310 kWh (10.0 kWh/day), daily electricity intensity stayed flat.',
    exampleHi:
      'यदि जून (30 दिन) में 300 kWh (10.0 kWh/दिन) और जुलाई (31 दिन) में 310 kWh (10.0 kWh/दिन) खर्च हुए, तो दैनिक खपत दर बिल्कुल समान रही।',
    pointsEn: [
      'WattWise counts both the start and end date inclusively (e.g., 2026-06-01 to 2026-06-30 = 30 days).',
      'Check bills for “estimated” meter readings vs. actual readings and note them when entering records.',
      'Avoid overlapping date ranges so additive totals never double-count the same days.',
    ],
    pointsHi: [
      'WattWise प्रारंभ और समाप्ति दोनों तिथियों को शामिल करता है (जैसे 1 जून से 30 जून = 30 दिन)।',
      'बिल पर अनुमानित बनाम वास्तविक मीटर रीडिंग जांचें और रिकॉर्ड जोड़ते समय नोट लिखें।',
      'ओवरलैप होने वाली तिथियों से बचें ताकि कुल योग में दिन दो बार न गिने जाएं।',
    ],
    ctaRoute: 'analysis',
    ctaLabelEn: 'Review your records',
    ctaLabelHi: 'अपने रिकॉर्ड देखें',
  },
  {
    id: 'tariffs',
    eyebrowEn: '03 · Pricing',
    eyebrowHi: '03 · टैरिफ दरें',
    titleEn: 'Flat rate vs. progressive slab tariffs',
    titleHi: 'फ्लैट रेट बनाम प्रोग्रेसिव स्लैब टैरिफ',
    summaryEn:
      'Under a flat tariff every kWh costs the same. Under a progressive slab tariff, higher blocks of monthly usage are billed at higher rates — so trimming usage reduces the most expensive top slab first.',
    summaryHi:
      'फ्लैट टैरिफ में हर kWh की दर समान होती है। प्रोग्रेसिव स्लैब टैरिफ में अधिक खपत वाले स्लैब की दर अधिक होती है — इसलिए बचत सबसे पहले सबसे महंगे ऊपरी स्लैब से होती है।',
    exampleEn:
      'If a household uses 385 kWh under a slab schedule where units above 300 kWh cost ₹9/kWh, saving 40 kWh avoids ₹360 (40 × ₹9) rather than the lower first-slab rate.',
    exampleHi:
      'यदि कोई घर 385 kWh खर्च करता है और 300 kWh से ऊपर की दर ₹9/kWh है, तो 40 kWh बचाने पर ऊपरी स्लैब के ₹360 (40 × ₹9) बचते हैं।',
    pointsEn: [
      'Fixed monthly charges stay constant regardless of small kWh reductions.',
      'Always compare full baseline vs. optimized monthly bills under slab tariffs when a recent monthly bill exists.',
      'When you enter an actual bill total, WattWise displays that real figure ahead of modeled estimates.',
    ],
    pointsHi: [
      'निश्चित मासिक शुल्क (Fixed charge) छोटी बचत के बावजूद समान रहता है।',
      'स्लैब टैरिफ में संभव होने पर पूरे मासिक बिल (आधार बनाम अनुकूलित) की तुलना करें।',
      'जब आप वास्तविक बिल राशि दर्ज करते हैं, तो WattWise अनुमान के बजाय उसी को प्राथमिकता देता है।',
    ],
    ctaRoute: 'settings',
    ctaLabelEn: 'Configure workspace tariff',
    ctaLabelHi: 'टैरिफ सेटिंग्स खोलें',
  },
  {
    id: 'carbon-emissions',
    eyebrowEn: '04 · Carbon provenance',
    eyebrowHi: '04 · कार्बन उत्सर्जन',
    titleEn: 'Grid emission factors and provenance labels',
    titleHi: 'ग्रिड उत्सर्जन गुणांक और स्रोत पारदर्शिता',
    summaryEn:
      'Electricity itself produces no smoke at the wall socket, but generating power on the grid emits greenhouse gases depending on the regional mix of coal, hydro, solar, wind, and nuclear generation.',
    summaryHi:
      'सॉकेट पर बिजली से धुआं नहीं निकलता, लेकिन ग्रिड पर बिजली उत्पादन के स्रोत (कोयला, सौर, पवन, जलविद्युत आदि) के अनुसार ग्रीनहाउस गैस उत्सर्जन होता है।',
    formula: 'kg CO₂e = Electricity (kWh) × Grid emission factor (kg CO₂e/kWh)',
    exampleEn:
      'WattWise starts with an explicitly labeled illustrative factor (0.727 kg CO₂e/kWh). Replace it with an official sourced factor (e.g., Central Electricity Authority baseline database) before external reporting.',
    exampleHi:
      'WattWise एक स्पष्ट रूप से चिह्नित उदाहरणात्मक गुणांक (0.727 kg CO₂e/kWh) से शुरू होता है। आधिकारिक रिपोर्टिंग से पहले सत्यापित स्रोत (जैसे CEA डेटाबेस) से इसे अपडेट करें।',
    pointsEn: [
      '“Illustrative” means example placeholder only; “Sourced” means you entered a verified publication name, year, and region.',
      '1,000 kg CO₂e equals 1 metric tonne CO₂e.',
    ],
    pointsHi: [
      '"Illustrative" का अर्थ केवल उदाहरण मान है; "Sourced" का अर्थ है कि आपने सत्यापित स्रोत, वर्ष और क्षेत्र दर्ज किया है।',
      '1,000 kg CO₂e = 1 मीट्रिक टन CO₂e।',
    ],
  },
  {
    id: 'anomalies',
    eyebrowEn: '05 · Statistics',
    eyebrowHi: '05 · सांख्यिकी',
    titleEn: 'How WattWise checks for unusual bills (Median + MAD)',
    titleHi: 'असामान्य बिलों की जांच (Median + MAD विधि)',
    summaryEn:
      'Instead of simple averages that get skewed by one extreme month, WattWise uses the preceding median and Median Absolute Deviation (MAD) across comparable billing periods.',
    summaryHi:
      'सामान्य औसत एक असामान्य महीने से प्रभावित हो जाता है। इसलिए WattWise पिछली तुलनीय अवधियों के मीडियन (Median) और MAD (Median Absolute Deviation) का उपयोग करता है।',
    formula: 'Modified z-score = 0.6745 × (x − median) ÷ MAD',
    exampleEn:
      'At least 3 preceding comparable periods (within a 1.35× day-count ratio) are required before flagging a bill as higher or lower than expected.',
    exampleHi:
      'किसी बिल को अपेक्षा से अधिक या कम चिह्नित करने से पहले कम से कम 3 पिछली तुलनीय अवधियां आवश्यक होती हैं।',
    pointsEn: [
      'A statistical flag means “worth checking” — never an automatic diagnosis of a fault or leak.',
      'Common benign explanations include heatwaves, exams, extra events, estimated meter catch-ups, or new appliances.',
    ],
    pointsHi: [
      'सांख्यिकीय संकेत का अर्थ केवल "जांच करने योग्य" है — यह किसी खराबी का स्वचालित प्रमाण नहीं है।',
      'गर्मी की लहर, परीक्षाएं, विशेष कार्यक्रम या पिछले अनुमानित बिल का समायोजन सामान्य कारण हो सकते हैं।',
    ],
  },
  {
    id: 'limitations',
    eyebrowEn: '06 · Honest limits',
    eyebrowHi: '06 · सीमाएं',
    titleEn: 'Simulated savings vs. observed bill reductions',
    titleHi: 'सिम्युलेटेड बचत बनाम वास्तविक बिल में कमी',
    summaryEn:
      'Software-only calculators cannot watch when every switch is flipped. Treat Virtual auditor numbers as planning estimates and verify real progress using future utility bills.',
    summaryHi:
      'सॉफ्टवेयर-आधारित कैलकुलेटर यह नहीं देख सकता कि हर स्विच कब बंद हुआ। वर्चुअल ऑडिटर के परिणामों को योजना अनुमान मानें और वास्तविक प्रगति अगले बिजली बिलों से जांचें।',
    exampleEn:
      'Even when a bill drops 12% after completing an action, cooler weather or school holidays may share part of the change.',
    exampleHi:
      'यदि किसी कार्य के बाद बिल 12% कम होता है, तब भी ठंडे मौसम या छुट्टियों का योगदान हो सकता है।',
    pointsEn: [
      'WattWise never copies synthetic demonstration records into a real saved workspace.',
      'Reduction goals strictly measure recorded consumption, keeping modeled savings separate.',
    ],
    pointsHi: [
      'WattWise कभी भी सिंथेटिक डेमो डेटा को आपके वास्तविक कार्यक्षेत्र में कॉपी नहीं करता।',
      'बचत लक्ष्य केवल दर्ज बिजली बिलों से मापे जाते हैं, अनुमानित बचत को अलग रखा जाता है।',
    ],
    ctaRoute: 'actions',
    ctaLabelEn: 'Go to Action plan',
    ctaLabelHi: 'कार्य योजना पर जाएं',
  },
];

export const LearnPage: React.FC<LearnPageProps> = ({ onNavigate }) => {
  const { language, t } = useLanguage();
  const [openId, setOpenId] = useState<AiConceptId | ''>('watts-vs-kwh');
  const [aiTopicId, setAiTopicId] = useState<AiConceptId | null>(null);
  const isHi = language === 'hi';

  return (
    <div className="space-y-8 atlas-fade-in">
      <header className="border-b border-[#D8DED3] pb-6">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-[#586B60]">
          {t.learnPage.kicker}
        </p>
        <h1 className="mt-2 font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#193C31]">
          {t.learnPage.title}
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#586B60]">
          {t.learnPage.subtitle}
        </p>
      </header>

      <div className="atlas-surface divide-y divide-[#D8DED3] rounded-2xl overflow-hidden">
        {TOPICS.map((topic) => {
          const isOpen = openId === topic.id;
          const isAiOpen = aiTopicId === topic.id;
          return (
            <section key={topic.id} className="bg-white">
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={`learn-panel-${topic.id}`}
                onClick={() => setOpenId(isOpen ? '' : topic.id)}
                className="w-full min-h-[64px] px-5 sm:px-6 py-4 text-left flex items-center justify-between gap-4 hover:bg-[#F4F3EC]/70 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#193C31]"
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#586B60]">
                    {isHi ? topic.eyebrowHi : topic.eyebrowEn}
                  </p>
                  <h2 className="mt-0.5 text-base sm:text-lg font-semibold text-[#193C31]">
                    {isHi ? topic.titleHi : topic.titleEn}
                  </h2>
                </div>
                <span className="shrink-0 text-[#586B60]" aria-hidden="true">
                  {isOpen ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
                </span>
              </button>

              <AnimatePresence initial={false}>
                {isOpen && (
                  <m.div
                    id={`learn-panel-${topic.id}`}
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.24, ease: ATLAS_EASE }}
                    className="px-5 sm:px-6 pb-6 pt-1 space-y-4"
                  >
                    <p className="text-sm leading-relaxed text-[#222925] max-w-3xl">
                      {isHi ? topic.summaryHi : topic.summaryEn}
                    </p>

                    <LearnInteractiveDemo topicId={topic.id} language={language} />

                    {topic.formula && (
                      <div className="rounded-xl border border-[#D8DED3] bg-[#F4F3EC] px-4 py-3 font-mono text-xs sm:text-sm text-[#193C31] overflow-x-auto">
                        {topic.formula}
                      </div>
                    )}

                    <div className="rounded-xl border border-[#648575]/35 bg-[#E2EBD6]/55 px-4 py-3 text-sm text-[#222925]">
                      {isHi ? topic.exampleHi : topic.exampleEn}
                    </div>

                    <ul className="space-y-2 text-sm text-[#586B60] list-disc pl-5">
                      {(isHi ? topic.pointsHi : topic.pointsEn).map((pt, idx) => (
                        <li key={idx} className="leading-relaxed">
                          {pt}
                        </li>
                      ))}
                    </ul>

                    <div className="pt-1 flex flex-wrap items-center gap-2.5">
                      {topic.ctaRoute && (
                        <button
                          type="button"
                          onClick={() => onNavigate(topic.ctaRoute!)}
                          className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl border border-[#193C31] text-sm font-medium text-[#193C31] hover:bg-[#193C31] hover:text-white transition-colors duration-150 active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#193C31] focus-visible:ring-offset-2 whitespace-nowrap"
                        >
                          <span>{isHi ? topic.ctaLabelHi : topic.ctaLabelEn}</span>
                          <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setAiTopicId(isAiOpen ? null : topic.id)}
                        aria-expanded={isAiOpen}
                        className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl border border-[#D8DED3] bg-[#F4F3EC]/70 text-xs sm:text-sm font-medium text-[#193C31] hover:bg-[#E2EBD6] transition-colors whitespace-nowrap"
                      >
                        <Sparkles className="h-3.5 w-3.5 text-[#648575]" aria-hidden="true" />
                        <span>
                          {isAiOpen
                            ? isHi
                              ? 'AI व्याख्या छिपाएं'
                              : 'Hide AI explainer'
                            : t.actionsPage.aiTaskConcept}
                        </span>
                      </button>
                    </div>

                    <AnimatePresence initial={false}>
                      {isAiOpen && (
                        <m.div
                          initial={{ opacity: 0, y: -4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.2, ease: ATLAS_EASE }}
                        >
                          <AiAssistantPanel
                            onNavigate={onNavigate}
                            compact
                            availableTasks={['educational_concept']}
                            conceptId={topic.id}
                            titleOverride={
                              isHi ? 'वैकल्पिक AI विषय व्याख्या' : 'Optional AI concept explainer'
                            }
                            subtitleOverride={
                              isHi
                                ? 'केवल क्लिक करने पर आपके कार्यक्षेत्र के गैर-पहचान योग्य आंकड़ों से इस अवधारणा को समझाता है।'
                                : 'Connects this concept strictly to your workspace’s non-identifying metrics when you click below.'
                            }
                          />
                        </m.div>
                      )}
                    </AnimatePresence>
                  </m.div>
                )}
              </AnimatePresence>
            </section>
          );
        })}
      </div>
    </div>
  );
};
