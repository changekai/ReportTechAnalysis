import { useState, useRef, useCallback } from 'react';
import { GoogleGenAI, Type } from '@google/genai';
import JSZip from 'jszip';
import ReactMarkdown from 'react-markdown';
import { Upload, FileText, ChevronRight, ChevronLeft, Loader2, Search, Lightbulb, TrendingUp, Link as LinkIcon, AlertCircle } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

// Initialize Gemini API
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

interface SlideInsight {
  slideNumber: number;
  originalText: string;
  hasTechOrVendor: boolean;
  techAnalysis?: string;
  industryOpportunities?: string;
  links?: { title: string; url: string }[];
}

export default function App() {
  const [file, setFile] = useState<File | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [insights, setInsights] = useState<SlideInsight[]>([]);
  const [currentSlideIndex, setCurrentSlideIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setFile(e.target.files[0]);
      setInsights([]);
      setError(null);
    }
  };

  const handleDrop = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      setFile(e.dataTransfer.files[0]);
      setInsights([]);
      setError(null);
    }
  }, []);

  const extractTextFromPptx = async (file: File) => {
    const zip = new JSZip();
    const loadedZip = await zip.loadAsync(file);
    
    const slideRegex = /^ppt\/slides\/slide(\d+)\.xml$/;
    const slides: { slideNumber: number, text: string }[] = [];

    for (const relativePath of Object.keys(loadedZip.files)) {
      const match = relativePath.match(slideRegex);
      if (match) {
        const slideNum = parseInt(match[1], 10);
        const content = await loadedZip.files[relativePath].async('text');
        
        // Extract text from <a:t> tags
        const textMatches = content.match(/<a:t>([^<]*)<\/a:t>/g);
        const slideText = textMatches ? textMatches.map(t => t.replace(/<\/?a:t>/g, '')).join(' ') : '';
        
        if (slideText.trim()) {
          slides.push({ slideNumber: slideNum, text: slideText });
        }
      }
    }
    
    // Sort by slide number
    slides.sort((a, b) => a.slideNumber - b.slideNumber);
    return slides;
  };

  const analyzeFile = async () => {
    if (!file) return;
    
    setIsAnalyzing(true);
    setError(null);
    
    try {
      let promptContent: any;
      
      if (file.name.toLowerCase().endsWith('.pptx')) {
        const extractedSlides = await extractTextFromPptx(file);
        if (extractedSlides.length === 0) {
          throw new Error("無法從簡報中提取文字，請確認檔案內容或轉存為 PDF 後再試。");
        }
        
        const slidesText = extractedSlides.map(s => `第 ${s.slideNumber} 頁:\n${s.text}`).join('\n\n---\n\n');
        promptContent = `以下是從一份經理人會議簡報 (PPTX) 中提取的逐頁文字內容：\n\n${slidesText}`;
        
      } else if (file.name.toLowerCase().endsWith('.pdf')) {
        const arrayBuffer = await file.arrayBuffer();
        const base64Data = btoa(new Uint8Array(arrayBuffer).reduce((data, byte) => data + String.fromCharCode(byte), ''));
        
        promptContent = [
          {
            inlineData: {
              data: base64Data,
              mimeType: "application/pdf"
            }
          },
          "這是一份經理人會議簡報 (PDF)。"
        ];
      } else {
        throw new Error("不支援的檔案格式，請上傳 PPTX 或 PDF 檔案。");
      }

      const systemInstruction = `你是一個數位轉型研究院的高階 AI 顧問。你的任務是分析經理人會議的簡報，並提供技術與產業的洞察，以協助中心主任與組長進行後續的布局。
請逐頁分析這份簡報。對於每一頁：
1. 擷取該頁的「簡報原文」(originalText)，請盡量保留完整的重點。
2. 判斷該頁是否有提及「技術研發」或「廠商/業者/產業」(hasTechOrVendor)。
3. 如果有提及，請提供：
   - 技術分析/洞察/建議 (techAnalysis)：有哪些類似的新技術可以幫上忙？技術發展趨勢為何？
   - 業者/產業的可能 (industryOpportunities)：有哪些潛在客戶？可以做什麼產業串聯或落地應用？
   - 相關連結 (links)：提供與該技術或產業相關的報導、GitHub 專案或 Hugging Face 模型的連結。
請以 JSON 陣列的格式輸出，每個元素代表一頁簡報的分析結果。`;

      const response = await ai.models.generateContent({
        model: "gemini-3.1-pro-preview",
        contents: promptContent,
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            description: "簡報逐頁分析結果",
            items: {
              type: Type.OBJECT,
              properties: {
                slideNumber: { type: Type.INTEGER, description: "簡報頁碼" },
                originalText: { type: Type.STRING, description: "簡報原文重點摘錄" },
                hasTechOrVendor: { type: Type.BOOLEAN, description: "是否有提及技術或廠商/產業" },
                techAnalysis: { type: Type.STRING, description: "技術分析/洞察/建議 (Markdown 格式)" },
                industryOpportunities: { type: Type.STRING, description: "業者/產業的可能 (Markdown 格式)" },
                links: {
                  type: Type.ARRAY,
                  description: "相關連結",
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING, description: "連結標題" },
                      url: { type: Type.STRING, description: "網址" }
                    }
                  }
                }
              },
              required: ["slideNumber", "originalText", "hasTechOrVendor"]
            }
          }
        }
      });

      const resultText = response.text;
      if (resultText) {
        const parsedInsights = JSON.parse(resultText) as SlideInsight[];
        setInsights(parsedInsights);
        setCurrentSlideIndex(0);
      } else {
        throw new Error("AI 回應為空。");
      }

    } catch (err: any) {
      console.error(err);
      setError(err.message || "分析過程中發生錯誤，請稍後再試。");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const currentSlide = insights[currentSlideIndex];

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 font-sans flex flex-col">
      {/* Header */}
      <header className="bg-white border-b border-neutral-200 px-6 py-4 flex items-center justify-between sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <div className="bg-blue-600 text-white p-2 rounded-lg">
            <Lightbulb size={24} />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">AI 經理人簡報洞察系統</h1>
            <p className="text-xs text-neutral-500">數位轉型研究院 - 技術與產業機會探索</p>
          </div>
        </div>
        
        {/* Upload Area in Header if already uploaded */}
        {file && !isAnalyzing && insights.length > 0 && (
          <div className="flex items-center gap-4">
            <span className="text-sm font-medium text-neutral-600 flex items-center gap-2">
              <FileText size={16} />
              {file.name}
            </span>
            <button 
              onClick={() => fileInputRef.current?.click()}
              className="px-4 py-2 text-sm font-medium text-blue-600 bg-blue-50 rounded-md hover:bg-blue-100 transition-colors"
            >
              重新上傳
            </button>
            <input 
              type="file" 
              ref={fileInputRef} 
              onChange={handleFileChange} 
              accept=".pptx,.pdf" 
              className="hidden" 
            />
          </div>
        )}
      </header>

      <main className="flex-1 flex flex-col p-6 max-w-7xl mx-auto w-full">
        {!file || (file && insights.length === 0 && !isAnalyzing && !error) ? (
          <div className="flex-1 flex items-center justify-center">
            <div 
              className="w-full max-w-2xl border-2 border-dashed border-neutral-300 rounded-2xl p-12 text-center bg-white hover:border-blue-500 hover:bg-blue-50/50 transition-all cursor-pointer"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
            >
              <input 
                type="file" 
                ref={fileInputRef} 
                onChange={handleFileChange} 
                accept=".pptx,.pdf" 
                className="hidden" 
              />
              <div className="bg-blue-100 text-blue-600 w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-6">
                <Upload size={32} />
              </div>
              <h2 className="text-2xl font-semibold mb-2">上傳經理人會議簡報</h2>
              <p className="text-neutral-500 mb-8">支援 PPTX 與 PDF 格式。AI 將自動為您分析技術趨勢與產業落地機會。</p>
              
              {file && (
                <div className="bg-white border border-neutral-200 rounded-lg p-4 flex items-center justify-between shadow-sm mb-6">
                  <div className="flex items-center gap-3">
                    <FileText className="text-blue-500" />
                    <span className="font-medium">{file.name}</span>
                  </div>
                  <button 
                    onClick={(e) => { e.stopPropagation(); analyzeFile(); }}
                    className="px-6 py-2 bg-blue-600 text-white font-medium rounded-md hover:bg-blue-700 transition-colors"
                  >
                    開始分析
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : isAnalyzing ? (
          <div className="flex-1 flex flex-col items-center justify-center">
            <Loader2 size={48} className="text-blue-600 animate-spin mb-6" />
            <h2 className="text-2xl font-semibold mb-2">AI 正在深度分析簡報內容...</h2>
            <p className="text-neutral-500">這可能需要幾十秒的時間，請稍候。</p>
          </div>
        ) : error ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="bg-red-50 text-red-700 p-6 rounded-xl max-w-lg text-center border border-red-200">
              <AlertCircle size={48} className="mx-auto mb-4 text-red-500" />
              <h3 className="text-lg font-bold mb-2">分析失敗</h3>
              <p className="mb-6">{error}</p>
              <button 
                onClick={() => { setError(null); setFile(null); }}
                className="px-6 py-2 bg-red-600 text-white font-medium rounded-md hover:bg-red-700 transition-colors"
              >
                重新嘗試
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col h-full">
            {/* Slide Navigation */}
            <div className="flex items-center justify-between bg-white p-4 rounded-xl border border-neutral-200 mb-6 shadow-sm">
              <button 
                onClick={() => setCurrentSlideIndex(prev => Math.max(0, prev - 1))}
                disabled={currentSlideIndex === 0}
                className="p-2 rounded-md hover:bg-neutral-100 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 font-medium"
              >
                <ChevronLeft size={20} /> 上一頁
              </button>
              
              <div className="flex items-center gap-2 overflow-x-auto px-4 hide-scrollbar">
                {insights.map((insight, idx) => (
                  <button
                    key={idx}
                    onClick={() => setCurrentSlideIndex(idx)}
                    className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-medium transition-colors shrink-0 ${
                      currentSlideIndex === idx 
                        ? 'bg-blue-600 text-white shadow-md' 
                        : insight.hasTechOrVendor 
                          ? 'bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200' 
                          : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                    }`}
                    title={insight.hasTechOrVendor ? "包含技術/產業洞察" : "無特殊洞察"}
                  >
                    {insight.slideNumber}
                  </button>
                ))}
              </div>

              <button 
                onClick={() => setCurrentSlideIndex(prev => Math.min(insights.length - 1, prev + 1))}
                disabled={currentSlideIndex === insights.length - 1}
                className="p-2 rounded-md hover:bg-neutral-100 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 font-medium"
              >
                下一頁 <ChevronRight size={20} />
              </button>
            </div>

            {/* Split View */}
            <AnimatePresence mode="wait">
              {currentSlide && (
                <motion.div 
                  key={currentSlideIndex}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.2 }}
                  className="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-6 min-h-[500px]"
                >
                  {/* Left: Original Content */}
                  <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden flex flex-col">
                    <div className="bg-neutral-50 border-b border-neutral-200 px-6 py-4 flex items-center gap-2">
                      <FileText size={18} className="text-neutral-500" />
                      <h3 className="font-semibold text-neutral-700">簡報原文 (第 {currentSlide.slideNumber} 頁)</h3>
                    </div>
                    <div className="p-6 overflow-y-auto flex-1 prose prose-neutral max-w-none">
                      {currentSlide.originalText ? (
                        <ReactMarkdown>{currentSlide.originalText}</ReactMarkdown>
                      ) : (
                        <p className="text-neutral-400 italic">此頁無文字內容或無法提取。</p>
                      )}
                    </div>
                  </div>

                  {/* Right: AI Insights */}
                  <div className="bg-white rounded-2xl border border-blue-100 shadow-sm overflow-hidden flex flex-col relative">
                    <div className="bg-blue-50/50 border-b border-blue-100 px-6 py-4 flex items-center gap-2">
                      <Search size={18} className="text-blue-600" />
                      <h3 className="font-semibold text-blue-900">AI 洞察與建議</h3>
                    </div>
                    
                    <div className="p-6 overflow-y-auto flex-1">
                      {currentSlide.hasTechOrVendor ? (
                        <div className="space-y-8">
                          {/* Tech Analysis */}
                          {currentSlide.techAnalysis && (
                            <section>
                              <div className="flex items-center gap-2 mb-3 text-blue-800">
                                <Lightbulb size={20} />
                                <h4 className="text-lg font-bold">技術分析 / 建議</h4>
                              </div>
                              <div className="prose prose-blue max-w-none text-neutral-700 bg-blue-50/30 p-5 rounded-xl border border-blue-100/50">
                                <ReactMarkdown>{currentSlide.techAnalysis}</ReactMarkdown>
                              </div>
                            </section>
                          )}

                          {/* Industry Opportunities */}
                          {currentSlide.industryOpportunities && (
                            <section>
                              <div className="flex items-center gap-2 mb-3 text-emerald-700">
                                <TrendingUp size={20} />
                                <h4 className="text-lg font-bold">業者 / 產業落地可能</h4>
                              </div>
                              <div className="prose prose-emerald max-w-none text-neutral-700 bg-emerald-50/30 p-5 rounded-xl border border-emerald-100/50">
                                <ReactMarkdown>{currentSlide.industryOpportunities}</ReactMarkdown>
                              </div>
                            </section>
                          )}

                          {/* Links */}
                          {currentSlide.links && currentSlide.links.length > 0 && (
                            <section>
                              <div className="flex items-center gap-2 mb-3 text-purple-700">
                                <LinkIcon size={20} />
                                <h4 className="text-lg font-bold">相關資源連結</h4>
                              </div>
                              <ul className="space-y-2">
                                {currentSlide.links.map((link, idx) => (
                                  <li key={idx}>
                                    <a 
                                      href={link.url} 
                                      target="_blank" 
                                      rel="noopener noreferrer"
                                      className="flex items-start gap-2 p-3 rounded-lg border border-neutral-200 hover:border-purple-300 hover:bg-purple-50 transition-colors group"
                                    >
                                      <LinkIcon size={16} className="text-neutral-400 group-hover:text-purple-500 mt-0.5 shrink-0" />
                                      <span className="text-sm font-medium text-neutral-700 group-hover:text-purple-700 line-clamp-2">
                                        {link.title}
                                      </span>
                                    </a>
                                  </li>
                                ))}
                              </ul>
                            </section>
                          )}
                        </div>
                      ) : (
                        <div className="h-full flex flex-col items-center justify-center text-neutral-400">
                          <Search size={48} className="mb-4 opacity-20" />
                          <p>此頁未偵測到明顯的技術研發或產業/廠商資訊。</p>
                          <p className="text-sm mt-2">請切換至其他頁面查看洞察。</p>
                        </div>
                      )}
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </main>
    </div>
  );
}
