/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from 'react';
import { GoogleGenAI } from "@google/genai";
import { 
  Printer, 
  Wand2, 
  Settings2, 
  Layers, 
  Box, 
  Download, 
  History, 
  ChevronRight,
  Info,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Image as ImageIcon,
  Home,
  Grid,
  Settings,
  Trash2,
  FileUp,
  X,
  FileText,
  Search
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import ReactMarkdown from 'react-markdown';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { jsPDF } from 'jspdf';
import { toPng } from 'html-to-image';

// Utility for tailwind classes
function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Fallback for random UUID
const generateId = () => {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return crypto.randomUUID();
    }
  } catch (e) {
    // Fallback
  }
  return Math.random().toString(36).substring(2, 15) + Date.now().toString(36);
};

// --- Types ---

interface PrintProject {
  id: string;
  title: string;
  description: string;
  technicalSpecs?: string | Record<string, any>;
  material: string;
  infill: string;
  layerHeight: string;
  supports: boolean;
  estimatedTime: string;
  estimatedWeight: string;
  difficulty: 'Iniciante' | 'Intermediário' | 'Avançado';
  instructions: string;
  openScadCode?: string;
  imageUrl?: string;
  timestamp: number;
  sources?: { title: string; uri: string }[];
}

// --- App Component ---

export default function App() {
  const [prompt, setPrompt] = useState('');
  const [uploadedFile, setUploadedFile] = useState<{ name: string; type: string; data: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const [project, setProject] = useState<PrintProject | null>(null);
  const [history, setHistory] = useState<PrintProject[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'home' | 'gallery' | 'settings'>('home');
  const projectRef = useRef<HTMLDivElement>(null);

  // Load history from localStorage
  useEffect(() => {
    const saved = localStorage.getItem('print_genius_history');
    if (saved) {
      try {
        setHistory(JSON.parse(saved));
      } catch (e) {
        console.error("Failed to parse history", e);
      }
    }
  }, []);

  // Save history to localStorage with quota management
  useEffect(() => {
    const saveHistory = (data: PrintProject[]) => {
      try {
        localStorage.setItem('print_genius_history', JSON.stringify(data));
        return true;
      } catch (e) {
        return false;
      }
    };

    // Try saving full history
    if (!saveHistory(history)) {
      console.warn("LocalStorage quota exceeded, attempting to prune history...");
      
      // If it fails, try pruning images from older items (except the most recent 2)
      const prunedHistory = history.map((item, index) => {
        if (index > 1 && item.imageUrl?.startsWith('data:')) {
          return { ...item, imageUrl: `https://picsum.photos/seed/${encodeURIComponent(item.title)}/400/300` };
        }
        return item;
      });

      if (!saveHistory(prunedHistory)) {
        // If still fails, remove all base64 images from history
        const minimalHistory = history.map(item => ({
          ...item,
          imageUrl: item.imageUrl?.startsWith('data:') 
            ? `https://picsum.photos/seed/${encodeURIComponent(item.title)}/400/300` 
            : item.imageUrl
        }));
        
        if (!saveHistory(minimalHistory)) {
          // Final fallback: just keep the last 3 items
          saveHistory(minimalHistory.slice(0, 3));
        }
      }
    }
  }, [history]);

  const downloadPDF = async () => {
    if (!project || !projectRef.current) return;
    
    try {
      // html-to-image handles modern CSS (like oklch/oklab) much better than html2canvas
      const dataUrl = await toPng(projectRef.current, {
        quality: 1,
        pixelRatio: 2,
        backgroundColor: '#E4E3E0',
        style: {
          transform: 'scale(1)',
          borderRadius: '0'
        }
      });
      
      if (!dataUrl) throw new Error("Failed to capture project image");

      const pdf = new jsPDF('p', 'mm', 'a4');
      const imgProps = pdf.getImageProperties(dataUrl);
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = (imgProps.height * pdfWidth) / imgProps.width;
      
      pdf.addImage(dataUrl, 'PNG', 0, 0, pdfWidth, pdfHeight);
      pdf.save(`projeto-3d-${project.title.toLowerCase().replace(/\s+/g, '-')}.pdf`);
    } catch (err) {
      console.error("PDF generation failed", err);
      setError("Erro ao gerar PDF. Tente novamente.");
    }
  };

  const clearHistory = () => {
    if (confirm("Tem certeza que deseja limpar todo o histórico?")) {
      setHistory([]);
      localStorage.removeItem('print_genius_history');
    }
  };

  const downloadSCAD = () => {
    if (!project || !project.openScadCode) return;
    
    const blob = new Blob([project.openScadCode], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.title.toLowerCase().replace(/\s+/g, '-')}.scad`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Check file size (limit to 4MB for safety)
    if (file.size > 4 * 1024 * 1024) {
      setError("O arquivo é muito grande. O limite é 4MB.");
      return;
    }

    const reader = new FileReader();
    reader.onloadend = () => {
      setUploadedFile({
        name: file.name,
        type: file.type,
        data: reader.result as string
      });
    };
    reader.readAsDataURL(file);
  };

  const removeFile = () => {
    setUploadedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const generateProject = async () => {
    if (!prompt.trim() && !uploadedFile) return;

    setLoading(true);
    setError(null);
    setProject(null);

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      
      // 1. Generate Project Details with Google Search Grounding
      const parts: any[] = [
        { text: `Você é um especialista em impressão 3D e design industrial de elite. 
        ${prompt ? `O usuário descreveu o seguinte: "${prompt}".` : 'O usuário não forneceu uma descrição textual, baseie-se inteiramente no arquivo anexo.'}
        ${uploadedFile ? `MUITO IMPORTANTE: O usuário forneceu uma imagem de referência (${uploadedFile.name}). Sua tarefa é criar um projeto de impressão 3D que seja IDENTICO ao que está na imagem. Analise meticulosamente a geometria, proporções, furos, encaixes e detalhes estéticos. O projeto gerado deve ser uma réplica fiel.` : ''}
        
        Use sua capacidade de pesquisa em TODA a biblioteca do Google (Google Search) para encontrar modelos similares, especificações técnicas de materiais, densidades reais e fóruns especializados (Thingiverse, Printables, Reddit) para fornecer as melhores configurações e instruções reais.
        
        Gere um plano de projeto detalhado em formato JSON com os seguintes campos:
        - title: Título curto e criativo (baseado no que você identificou na imagem/texto)
        - description: Descrição técnica detalhada do objeto identificado no anexo, explicando como ele será convertido para 3D de forma idêntica.
        - technicalSpecs: Um resumo das especificações técnicas encontradas via Google Search sobre este tipo de objeto (ex: tolerâncias comuns, resistência necessária).
        - material: Material recomendado (ex: PLA, PETG, ABS, Resina)
        - infill: Porcentagem de preenchimento recomendada
        - layerHeight: Altura da camada recomendada
        - supports: Booleano se precisa de suportes
        - estimatedTime: Tempo estimado de impressão
        - estimatedWeight: Peso estimado do objeto em gramas (ex: "45g")
        - difficulty: Um de ["Iniciante", "Intermediário", "Avançado"]
        - instructions: Guia passo a passo em Markdown para fatiamento e pós-processamento, citando técnicas comuns da comunidade para este modelo específico.
        - openScadCode: Um código OpenSCAD funcional e detalhado que gere uma versão paramétrica ou base do objeto identificado na imagem/texto. Tente ser o mais fiel possível à forma original.
        
        Responda APENAS o JSON.` }
      ];

      if (uploadedFile) {
        parts.push({
          inlineData: {
            data: uploadedFile.data.split(',')[1],
            mimeType: uploadedFile.type
          }
        });
      }

      const model = ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: { parts },
        config: {
          responseMimeType: "application/json",
          tools: [{ googleSearch: {} }]
        }
      });

      const response = await model;
      if (!response || !response.text) {
        throw new Error("Resposta da IA vazia ou inválida.");
      }
      
      const data = JSON.parse(response.text || '{}');
      
      // Extract grounding sources
      const sources = response.candidates?.[0]?.groundingMetadata?.groundingChunks?.map(chunk => ({
        title: chunk.web?.title || 'Fonte',
        uri: chunk.web?.uri || '#'
      })).filter(s => s.uri !== '#') || [];

      // 2. Generate Image of the object
      let imageUrl = '';
      try {
        const imageParts: any[] = [
          { text: `A high-quality 3D printed object: ${data.title || prompt}. Studio lighting, macro photography, showing 3D printing layers texture, on a 3D printer bed. ${uploadedFile ? 'This object must be IDENTICAL to the reference image provided.' : ''}` }
        ];

        if (uploadedFile && uploadedFile.type.startsWith('image/')) {
          imageParts.push({
            inlineData: {
              data: uploadedFile.data.split(',')[1],
              mimeType: uploadedFile.type
            }
          });
        }

        const imageResponse = await ai.models.generateContent({
          model: 'gemini-2.5-flash-image',
          contents: {
            parts: imageParts
          }
        });

        if (imageResponse.candidates?.[0]?.content?.parts) {
          for (const part of imageResponse.candidates[0].content.parts) {
            if (part.inlineData) {
              imageUrl = `data:image/png;base64,${part.inlineData.data}`;
              break;
            }
          }
        }
        
        if (!imageUrl) {
          imageUrl = `https://picsum.photos/seed/${encodeURIComponent(data.title || '3dprint')}/800/600`;
        }
      } catch (imgErr: any) {
        // Handle quota error silently and use fallback
        if (imgErr?.message?.includes('429') || imgErr?.message?.includes('RESOURCE_EXHAUSTED')) {
          console.warn("Quota de imagem excedida, usando fallback.");
        } else {
          console.error("Image generation failed", imgErr);
        }
        imageUrl = `https://picsum.photos/seed/${encodeURIComponent(data.title || '3dprint')}/800/600`;
      }

      const newProject: PrintProject = {
        title: data.title || 'Projeto Sem Título',
        description: data.description || 'Sem descrição.',
        technicalSpecs: data.technicalSpecs,
        material: data.material || 'PLA',
        infill: data.infill || '15%',
        layerHeight: data.layerHeight || '0.2mm',
        supports: !!data.supports,
        estimatedTime: data.estimatedTime || 'N/A',
        estimatedWeight: data.estimatedWeight || 'N/A',
        difficulty: data.difficulty || 'Intermediário',
        instructions: data.instructions || 'Siga as instruções padrão de fatiamento.',
        openScadCode: data.openScadCode,
        id: generateId(),
        imageUrl,
        timestamp: Date.now(),
        sources
      };

      setProject(newProject);
      setHistory(prev => [newProject, ...prev.slice(0, 9)]);
    } catch (err) {
      console.error(err);
      setError("Ocorreu um erro ao gerar seu projeto. Tente descrever de outra forma.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#E4E3E0] text-[#141414] font-sans selection:bg-[#141414] selection:text-[#E4E3E0]">
      {/* Header */}
      <header className="border-b border-[#141414] p-6 flex justify-between items-center bg-white/50 backdrop-blur-sm sticky top-0 z-50">
        <div className="flex items-center gap-3 cursor-pointer" onClick={() => setActiveTab('home')}>
          <div className="bg-[#141414] p-2 rounded-lg">
            <Printer className="text-[#E4E3E0] w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tighter uppercase italic font-serif">Projetos para <span className="not-italic font-sans font-light opacity-50">Impressora 3D</span></h1>
        </div>
        <nav className="hidden md:flex gap-8 text-sm font-medium uppercase tracking-widest">
          <button 
            onClick={() => setActiveTab('home')}
            className={cn("hover:line-through cursor-pointer transition-all", activeTab === 'home' && "line-through text-[#F27D26]")}
          >
            Início
          </button>
          <button 
            onClick={() => setActiveTab('gallery')}
            className={cn("hover:line-through cursor-pointer transition-all", activeTab === 'gallery' && "line-through text-[#F27D26]")}
          >
            Galeria
          </button>
          <button 
            onClick={() => setActiveTab('settings')}
            className={cn("hover:line-through cursor-pointer transition-all", activeTab === 'settings' && "line-through text-[#F27D26]")}
          >
            Configurações
          </button>
        </nav>
      </header>

      <main className="max-w-6xl mx-auto p-6 md:p-12">
        <AnimatePresence mode="wait">
          {activeTab === 'home' && (
            <motion.div
              key="home"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
            >
              {/* Hero Section */}
              <section className="mb-16">
                <div className="max-w-2xl">
                  <h2 className="text-5xl md:text-7xl font-bold leading-[0.9] tracking-tighter mb-8 uppercase italic font-serif">
                    Transforme <br />
                    Ideias em <br />
                    <span className="text-[#F27D26]">Projetos Reais.</span>
                  </h2>
                  <p className="text-xl opacity-70 mb-8 font-light leading-relaxed">
                    Descreva o que você quer imprimir e nossa IA gerará o plano de impressão completo, 
                    incluindo configurações recomendadas, visualização e instruções.
                  </p>
                  
                  <div className="relative group">
                    <textarea
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      placeholder="Ex: Um suporte de fone de ouvido futurista com tema cyberpunk..."
                      className="w-full h-40 p-6 bg-white border-2 border-[#141414] rounded-2xl text-lg focus:outline-none focus:ring-4 focus:ring-[#F27D26]/20 transition-all resize-none shadow-[8px_8px_0px_0px_rgba(20,20,20,1)] group-hover:shadow-[12px_12px_0px_0px_rgba(20,20,20,1)]"
                    />
                    
                    <div className="absolute bottom-4 left-4 flex items-center gap-2">
                      <input 
                        type="file"
                        ref={fileInputRef}
                        onChange={handleFileUpload}
                        accept="image/*,.pdf"
                        className="hidden"
                      />
                      <button 
                        onClick={() => fileInputRef.current?.click()}
                        className="bg-[#E4E3E0] p-2 rounded-lg hover:bg-[#141414] hover:text-white transition-colors flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest"
                        title="Upload de imagem ou PDF"
                      >
                        <FileUp className="w-4 h-4" />
                        <span className="hidden sm:inline">Anexar Referência</span>
                      </button>

                      {uploadedFile && (
                        <div className="bg-[#F27D26] text-white px-3 py-2 rounded-lg flex items-center gap-2 text-[10px] font-bold animate-in fade-in slide-in-from-left-2">
                          {uploadedFile.type.startsWith('image/') ? <ImageIcon className="w-3 h-3" /> : <FileText className="w-3 h-3" />}
                          <span className="max-w-[100px] truncate">{uploadedFile.name}</span>
                          <button onClick={removeFile} className="hover:scale-110 transition-transform">
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>

                    <button
                      onClick={generateProject}
                      disabled={loading || (!prompt.trim() && !uploadedFile)}
                      className="absolute bottom-4 right-4 bg-[#141414] text-[#E4E3E0] px-6 py-3 rounded-xl font-bold uppercase tracking-widest flex items-center gap-2 hover:bg-[#F27D26] hover:text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {loading ? (
                        <div className="flex items-center gap-2">
                          <Loader2 className="w-5 h-5 animate-spin" />
                          <span className="text-[10px] animate-pulse">Pesquisando na Web...</span>
                        </div>
                      ) : (
                        <Wand2 className="w-5 h-5" />
                      )}
                      {loading ? '' : 'Criar Projeto'}
                    </button>
                  </div>
                </div>
              </section>

              {/* Error State */}
              {error && (
                <motion.div 
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="mb-12 p-6 bg-red-50 border-2 border-red-200 rounded-2xl flex items-center gap-4 text-red-700"
                >
                  <AlertCircle className="w-6 h-6 flex-shrink-0" />
                  <p>{error}</p>
                </motion.div>
              )}

              {/* Result Section */}
              <AnimatePresence mode="wait">
                {project && (
                  <motion.div
                    key={project.id}
                    ref={projectRef}
                    id="project-capture-area"
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    className="grid grid-cols-1 lg:grid-cols-12 gap-8 mb-20 p-4 bg-[#E4E3E0]"
                  >
                    {/* Left Column: Image & Basic Info */}
                    <div className="lg:col-span-5 space-y-8">
                      <div className="relative aspect-square bg-white border-2 border-[#141414] rounded-3xl overflow-hidden shadow-[12px_12px_0px_0px_rgba(20,20,20,1)]">
                        {project.imageUrl ? (
                          <img 
                            src={project.imageUrl} 
                            alt={project.title} 
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center bg-gray-100 italic opacity-30">
                            Visualização indisponível
                          </div>
                        )}
                        <div className="absolute top-4 right-4 bg-white/90 backdrop-blur px-4 py-2 rounded-full border border-[#141414] text-xs font-bold uppercase tracking-tighter">
                          {project.difficulty}
                        </div>
                      </div>

                      <div className="bg-white border-2 border-[#141414] p-8 rounded-3xl shadow-[8px_8px_0px_0px_rgba(20,20,20,1)]">
                        <h3 className="text-xs uppercase tracking-[0.2em] font-bold opacity-40 mb-4 flex items-center gap-2">
                          <Settings2 className="w-4 h-4" /> Configurações Recomendadas
                        </h3>
                        <div className="grid grid-cols-2 gap-6">
                          <StatItem icon={<Box className="w-4 h-4" />} label="Material" value={project.material} />
                          <StatItem icon={<Layers className="w-4 h-4" />} label="Infill" value={project.infill} />
                          <StatItem icon={<Layers className="w-4 h-4" />} label="Camada" value={project.layerHeight} />
                          <StatItem icon={<Info className="w-4 h-4" />} label="Suportes" value={project.supports ? 'Sim' : 'Não'} />
                          <StatItem icon={<Wand2 className="w-4 h-4" />} label="Peso Est." value={project.estimatedWeight} />
                        </div>
                        <div className="mt-8 pt-8 border-t border-[#141414]/10 flex justify-between items-center gap-4">
                          <div className="flex-1">
                            <p className="text-[10px] uppercase opacity-40 font-bold">Tempo Estimado</p>
                            <p className="text-xl font-serif italic font-bold">{project.estimatedTime}</p>
                          </div>
                          <div className="flex gap-2">
                            {project.openScadCode && (
                              <button 
                                onClick={downloadSCAD}
                                className="bg-[#F27D26] text-white p-4 rounded-2xl hover:bg-[#141414] transition-colors cursor-pointer flex items-center gap-2"
                                title="Baixar Arquivo 3D (.SCAD)"
                              >
                                <Box className="w-6 h-6" />
                                <span className="hidden sm:inline text-xs font-bold uppercase tracking-widest">.SCAD</span>
                              </button>
                            )}
                            <button 
                              onClick={downloadPDF}
                              className="bg-[#141414] text-white p-4 rounded-2xl hover:bg-[#F27D26] transition-colors cursor-pointer"
                              title="Baixar PDF"
                            >
                              <Download className="w-6 h-6" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Right Column: Detailed Instructions */}
                    <div className="lg:col-span-7 space-y-8">
                      <div className="bg-white border-2 border-[#141414] p-8 md:p-12 rounded-3xl shadow-[12px_12px_0px_0px_rgba(20,20,20,1)]">
                        <h2 className="text-4xl font-serif italic font-bold mb-4">{project.title}</h2>
                        <p className="text-lg opacity-70 mb-6 leading-relaxed">{project.description}</p>
                        
                        {project.technicalSpecs && (
                          <div className="mb-10 p-6 bg-[#141414]/5 rounded-2xl border-l-4 border-[#F27D26]">
                            <h3 className="text-xs uppercase tracking-widest font-bold opacity-40 mb-2 flex items-center gap-2">
                              <Search className="w-3 h-3" /> Especificações Técnicas (Google Search)
                            </h3>
                            <div className="text-sm font-mono leading-relaxed">
                              {typeof project.technicalSpecs === 'string' ? (
                                project.technicalSpecs
                              ) : (
                                <ul className="space-y-1">
                                  {Object.entries(project.technicalSpecs).map(([key, value]) => (
                                    <li key={key}>
                                      <span className="font-bold opacity-60">{key}:</span> {typeof value === 'object' ? JSON.stringify(value) : String(value)}
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          </div>
                        )}
                        
                        <div className="prose prose-sm max-w-none prose-headings:font-serif prose-headings:italic prose-headings:mb-4 prose-p:opacity-80 prose-li:opacity-80">
                          <h3 className="text-xl font-bold mb-4 flex items-center gap-2">
                            <CheckCircle2 className="w-5 h-5 text-green-600" /> Guia de Impressão
                          </h3>
                          <ReactMarkdown>{project.instructions || ''}</ReactMarkdown>
                        </div>

                        {project.sources && project.sources.length > 0 && (
                          <div className="mt-10 pt-8 border-t border-[#141414]/10">
                            <h3 className="text-xs uppercase tracking-widest font-bold opacity-40 mb-4">Fontes e Referências (Google Search)</h3>
                            <div className="flex flex-wrap gap-3">
                              {project.sources.map((source, idx) => (
                                <a 
                                  key={idx} 
                                  href={source.uri} 
                                  target="_blank" 
                                  rel="noopener noreferrer"
                                  className="text-[10px] bg-[#E4E3E0] px-3 py-2 rounded-lg font-bold hover:bg-[#141414] hover:text-white transition-colors"
                                >
                                  {source.title}
                                </a>
                              ))}
                            </div>
                          </div>
                        )}

                        {project.openScadCode && (
                          <div className="mt-12">
                            <div className="flex justify-between items-center mb-4">
                              <h3 className="text-xs uppercase tracking-widest font-bold opacity-40">Código OpenSCAD (Base)</h3>
                              <button 
                                onClick={() => {
                                  navigator.clipboard.writeText(project.openScadCode || '');
                                  alert('Código copiado!');
                                }}
                                className="text-[10px] uppercase font-bold hover:underline cursor-pointer"
                              >
                                Copiar Código
                              </button>
                            </div>
                            <pre className="bg-[#141414] text-[#E4E3E0] p-6 rounded-2xl overflow-x-auto text-xs font-mono leading-relaxed border border-white/10">
                              {project.openScadCode}
                            </pre>
                          </div>
                        )}
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* History Section (Quick Access) */}
              {history.length > 0 && !project && (
                <section className="mt-20">
                  <h3 className="text-xs uppercase tracking-[0.3em] font-bold opacity-40 mb-8 flex items-center gap-2">
                    <History className="w-4 h-4" /> Projetos Recentes
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {history.map((item) => (
                      <button
                        key={item.id}
                        onClick={() => setProject(item)}
                        className="group bg-white border-2 border-[#141414] p-4 rounded-2xl flex items-center gap-4 text-left hover:bg-[#141414] hover:text-[#E4E3E0] transition-all"
                      >
                        <div className="w-16 h-16 rounded-xl overflow-hidden border border-[#141414]/10 flex-shrink-0">
                          <img src={item.imageUrl} alt="" className="w-full h-full object-cover" />
                        </div>
                        <div className="overflow-hidden">
                          <h4 className="font-bold truncate group-hover:text-white">{item.title}</h4>
                          <p className="text-[10px] uppercase opacity-40 truncate">{new Date(item.timestamp).toLocaleDateString()}</p>
                        </div>
                        <ChevronRight className="w-5 h-5 ml-auto opacity-20 group-hover:opacity-100" />
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </motion.div>
          )}

          {activeTab === 'gallery' && (
            <motion.div
              key="gallery"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="space-y-12"
            >
              <div className="flex justify-between items-end">
                <div>
                  <h2 className="text-5xl font-serif italic font-bold tracking-tighter uppercase">Galeria</h2>
                  <p className="opacity-60 font-light mt-2">Seu arquivo pessoal de criações inteligentes.</p>
                </div>
                {history.length > 0 && (
                  <button 
                    onClick={clearHistory}
                    className="flex items-center gap-2 text-xs uppercase font-bold text-red-600 hover:underline cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" /> Limpar Galeria
                  </button>
                )}
              </div>

              {history.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                  {history.map((item) => (
                    <motion.div
                      layout
                      key={item.id}
                      className="bg-white border-2 border-[#141414] rounded-3xl overflow-hidden shadow-[8px_8px_0px_0px_rgba(20,20,20,1)] hover:shadow-[12px_12px_0px_0px_rgba(20,20,20,1)] transition-all group"
                    >
                      <div className="aspect-video overflow-hidden border-b-2 border-[#141414]">
                        <img src={item.imageUrl} alt={item.title} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                      </div>
                      <div className="p-6">
                        <div className="flex justify-between items-start mb-2">
                          <h4 className="text-xl font-serif italic font-bold">{item.title}</h4>
                          <span className="text-[10px] uppercase font-bold px-2 py-1 bg-[#141414] text-white rounded-md">{item.difficulty}</span>
                        </div>
                        <p className="text-sm opacity-60 line-clamp-2 mb-6">{item.description}</p>
                        <button 
                          onClick={() => {
                            setProject(item);
                            setActiveTab('home');
                          }}
                          className="w-full py-3 bg-[#141414] text-white rounded-xl font-bold uppercase tracking-widest text-xs hover:bg-[#F27D26] transition-colors"
                        >
                          Ver Detalhes
                        </button>
                      </div>
                    </motion.div>
                  ))}
                </div>
              ) : (
                <div className="py-32 text-center border-2 border-dashed border-[#141414]/20 rounded-3xl">
                  <Grid className="w-12 h-12 mx-auto opacity-20 mb-4" />
                  <p className="text-xl font-serif italic opacity-40">Sua galeria está vazia.</p>
                  <button 
                    onClick={() => setActiveTab('home')}
                    className="mt-6 text-sm uppercase font-bold underline hover:text-[#F27D26]"
                  >
                    Comece a criar agora
                  </button>
                </div>
              )}
            </motion.div>
          )}

          {activeTab === 'settings' && (
            <motion.div
              key="settings"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="max-w-2xl mx-auto space-y-12"
            >
              <div>
                <h2 className="text-5xl font-serif italic font-bold tracking-tighter uppercase">Configurações</h2>
                <p className="opacity-60 font-light mt-2">Ajuste sua experiência no PrintGenius.</p>
              </div>

              <div className="space-y-6">
                <div className="bg-white border-2 border-[#141414] p-8 rounded-3xl shadow-[8px_8px_0px_0px_rgba(20,20,20,1)]">
                  <h3 className="text-lg font-bold mb-6 flex items-center gap-2">
                    <Settings className="w-5 h-5" /> Preferências de IA
                  </h3>
                  <div className="space-y-4">
                    <div className="flex justify-between items-center p-4 bg-[#E4E3E0]/30 rounded-xl">
                      <div>
                        <p className="font-bold text-sm">Geração de Imagens</p>
                        <p className="text-xs opacity-60">Ativar visualização realista de projetos</p>
                      </div>
                      <div className="w-12 h-6 bg-[#141414] rounded-full relative">
                        <div className="absolute right-1 top-1 w-4 h-4 bg-white rounded-full" />
                      </div>
                    </div>
                    <div className="flex justify-between items-center p-4 bg-[#E4E3E0]/30 rounded-xl">
                      <div>
                        <p className="font-bold text-sm">Código OpenSCAD</p>
                        <p className="text-xs opacity-60">Sempre tentar gerar código paramétrico</p>
                      </div>
                      <div className="w-12 h-6 bg-[#141414] rounded-full relative">
                        <div className="absolute right-1 top-1 w-4 h-4 bg-white rounded-full" />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="bg-white border-2 border-[#141414] p-8 rounded-3xl shadow-[8px_8px_0px_0px_rgba(20,20,20,1)]">
                  <h3 className="text-lg font-bold mb-6 flex items-center gap-2">
                    <Info className="w-5 h-5" /> Sobre o Sistema
                  </h3>
                  <div className="space-y-2 text-sm opacity-70">
                    <p>Versão: 1.0.4-beta</p>
                    <p>Modelos: Gemini 3 Flash & Gemini 2.5 Flash Image</p>
                    <p>Ambiente: AI Studio Build Mode</p>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Footer */}
      <footer className="border-t border-[#141414] p-12 mt-20 text-center">
        <p className="text-xs uppercase tracking-[0.5em] opacity-30 font-bold mb-4">Projetos para Impressora 3D © 2026</p>
        <div className="flex justify-center gap-8 opacity-40 text-xs font-bold uppercase tracking-widest">
          <a href="#" className="hover:opacity-100">Twitter</a>
          <a href="#" className="hover:opacity-100">Discord</a>
          <a href="#" className="hover:opacity-100">GitHub</a>
        </div>
      </footer>
    </div>
  );
}

function StatItem({ icon, label, value }: { icon: React.ReactNode, label: string, value: string }) {
  return (
    <div>
      <div className="flex items-center gap-2 text-[10px] uppercase opacity-40 font-bold mb-1">
        {icon} {label}
      </div>
      <div className="font-mono text-sm font-bold">{value}</div>
    </div>
  );
}
