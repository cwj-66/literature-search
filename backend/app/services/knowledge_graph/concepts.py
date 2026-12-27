"""Research concepts found literally in a title and abstract. No model, no network.

Two layers: a bilingual vocabulary that folds spelling variants onto one label, and
a phrase extractor for whatever the vocabulary does not know. The extractor only
returns complete noun phrases, so "large language model" can never become
"large language".
"""
import re
from functools import lru_cache

# label: spellings. Matching ignores case and treats hyphens and spaces alike.
VOCABULARY: dict[str, str] = {
    # Too general to explain why two papers belong together (see BROAD).
    "大语言模型": "large language model|large language models|language model|language models|llm|llms|大模型",
    "深度学习": "deep learning|deep neural network|deep neural networks",
    "机器学习": "machine learning",
    "神经网络": "neural network|neural networks",
    "自然语言处理": "natural language processing|nlp",
    "人工智能": "artificial intelligence",
    # Agents and reasoning
    "智能体": "ai agent|ai agents|llm agent|llm agents|language agent|language agents|autonomous agent|autonomous agents|agentic|agentic ai|agentic system|agentic systems|tool augmented agent|tool augmented agents|大模型智能体",
    "多智能体": "multi agent|multi agents|multiagent|multi agent system|multi agent systems|multi agent collaboration|multi agent coordination|collective agents",
    "工具调用": "tool use|tool usage|tool using|tool calling|function calling|tool selection|tool invocation|tool learning|tool integrated reasoning|tool augmented|tool integration|tool orchestration|dynamic tool selection|external tools|api calls|工具使用",
    "智能体推理": "agentic reasoning",
    "数学推理": "mathematical reasoning|math reasoning|mathematical problem solving|math word problems|math word problem|mathematical problems",
    "思维链": "chain of thought|cot|chain of thoughts",
    "推理能力": "reasoning ability|reasoning abilities|reasoning capability|reasoning capabilities|multi step reasoning|logical reasoning|complex reasoning",
    "任务规划": "planning|task planning|task decomposition|long horizon planning",
    "自我反思": "self reflection|reflexion|self correction|self critique|self refine",
    "自我进化": "self improving|self improvement|self evolving|self evolution|self evolve",
    "记忆机制": "agent memory|long term memory|memory mechanism|memory mechanisms|memory management|episodic memory",
    "智能体安全": "agent safety|prompt injection|sandboxing",
    # Training
    "强化学习": "reinforcement learning|rl|policy optimization|ppo|grpo|agentic rl",
    "偏好对齐": "rlhf|human feedback|preference optimization|dpo|direct preference optimization|preference learning|alignment",
    "奖励模型": "reward model|reward models|reward modeling|process reward",
    "模型微调": "fine tuning|finetuning|fine tuned|fine tune|supervised fine tuning|sft|instruction tuning|instruction following",
    "参数高效微调": "lora|parameter efficient|peft|adapter tuning",
    "从失败中学习": "learning from failure|learning from failures|negative examples|failed trajectories|failure trajectories|unsuccessful trajectories|learning from mistakes",
    "预训练": "pre training|pretraining|pre trained|pretrained",
    "知识蒸馏": "knowledge distillation|distillation",
    "模型压缩": "quantization|model compression|pruning",
    "合成数据": "synthetic data|data synthesis|data augmentation|synthetic dataset",
    "提示工程": "prompt engineering|prompting|in context learning|few shot prompting|prompt tuning",
    "持续学习": "continual learning|lifelong learning|catastrophic forgetting",
    "迁移学习": "transfer learning|domain adaptation|domain generalization",
    "小样本学习": "few shot learning|few shot|zero shot|zero shot learning",
    "对比学习": "contrastive learning",
    "自监督学习": "self supervised|self supervised learning|unsupervised learning",
    "联邦学习": "federated learning",
    "元学习": "meta learning",
    "模仿学习": "imitation learning|behavior cloning|behaviour cloning",
    "课程学习": "curriculum learning",
    # Evaluation
    "评测基准": "benchmark|benchmarks|benchmarking|leaderboard|leaderboards|evaluation framework|evaluation protocol|evaluation benchmark|评测",
    "失败分析": "failure analysis|failure modes|failure mode|failure taxonomy|error analysis|reasoning failures|agent limitations|tool use failures|planning failures",
    "评测有效性": "measurement validity|construct validity|benchmark contamination|data contamination|evaluation validity",
    "模型评审": "llm as a judge|llm judge|automatic evaluation|automated evaluation",
    "综述": "survey|a survey|systematic review|literature review|comprehensive review|综述",
    # Retrieval and knowledge
    "RAG": "rag|retrieval augmented generation|retrieval augmented|检索增强生成|检索增强",
    "Hallucination": "hallucination|hallucinations|幻觉",
    "信息检索": "information retrieval|dense retrieval|passage retrieval|document retrieval|retriever|retrievers",
    "重排序": "reranking|re ranking|reranker|rerankers",
    "知识图谱": "knowledge graph|knowledge graphs|graphrag|graph rag",
    "知识编辑": "knowledge editing|model editing",
    "问答": "question answering|open domain qa|multi hop qa|multi hop question answering",
    "推荐系统": "recommendation|recommender system|recommender systems|collaborative filtering",
    "文本嵌入": "text embedding|text embeddings|sentence embedding|sentence embeddings",
    "向量检索": "vector search|vector database|nearest neighbor search|approximate nearest neighbor",
    "文本摘要": "text summarization|summarization",
    "机器翻译": "machine translation",
    "情感分析": "sentiment analysis",
    "信息抽取": "information extraction|named entity recognition|relation extraction|entity linking",
    "事实核查": "fact checking|fact verification|factuality",
    "对话系统": "dialogue system|dialogue systems|conversational ai|chatbot|chatbots|multi turn dialogue",
    "长上下文": "long context|context window|context length|long document",
    # Code, web, science
    "代码生成": "code generation|program synthesis|code completion|code llm|code llms",
    "代码执行": "code interpreter|code interpreters|code execution|code sandbox",
    "软件工程": "software engineering|bug fixing|program repair|swe bench",
    "网页智能体": "web agent|web agents|web navigation|web browsing|gui agent|gui agents|computer use",
    "具身智能": "embodied|embodied agent|embodied agents|embodied ai|robotics|robot learning|robotic manipulation",
    "科学发现": "scientific discovery|ai for science|automated research|scientific research automation",
    "定理证明": "theorem proving|formal verification|formal proof",
    "表格数据": "tabular data|table understanding|text to sql|text2sql",
    # Models and modalities
    "注意力机制": "attention mechanism|self attention|attention mechanisms",
    "Transformer": "transformer|transformers",
    "混合专家": "mixture of experts|moe",
    "扩散模型": "diffusion model|diffusion models|latent diffusion|denoising diffusion",
    "生成对抗网络": "generative adversarial network|generative adversarial networks|gan|gans",
    "图神经网络": "graph neural network|graph neural networks|gnn|gnns|graph convolutional",
    "状态空间模型": "state space model|state space models|mamba",
    "多模态": "multimodal|multi modal|vision language|vision language model|vision language models|visual language|mllm|mllms",
    "视觉问答": "visual question answering|vqa",
    "图像生成": "image generation|text to image|image synthesis",
    "视频理解": "video understanding|video generation|text to video",
    "目标检测": "object detection",
    "图像分割": "image segmentation|semantic segmentation|instance segmentation",
    "图像分类": "image classification|image recognition",
    "三维重建": "3d reconstruction|neural radiance field|neural radiance fields|nerf|gaussian splatting",
    "语音识别": "speech recognition|speech synthesis|text to speech",
    "时间序列": "time series|time series forecasting",
    "自动驾驶": "autonomous driving|self driving",
    # Trust and systems
    "可解释性": "interpretability|explainability|explainable ai|mechanistic interpretability|explainable",
    "安全对齐": "jailbreak|jailbreaking|red teaming|ai safety|safety alignment|harmful content",
    "鲁棒性": "adversarial attack|adversarial attacks|adversarial robustness|adversarial examples|robustness",
    "隐私保护": "differential privacy|privacy preserving|data privacy",
    "公平性": "fairness|social bias|algorithmic bias",
    "不确定性估计": "uncertainty estimation|uncertainty quantification|calibration",
    "因果推断": "causal inference|causal discovery|causal reasoning",
    "推理加速": "inference acceleration|speculative decoding|efficient inference|kv cache|inference efficiency",
    "分布式训练": "distributed training|data parallelism|model parallelism",
    "规模定律": "scaling law|scaling laws|test time compute|test time scaling|inference time scaling",
    "边缘计算": "edge computing|edge device|edge devices|on device",
    "供应链": "supply chain|supply chains",
    "医疗健康": "clinical|healthcare|medical diagnosis|medical imaging|electronic health records",
    "教育应用": "intelligent tutoring|educational technology|students learning",
    "人机交互": "human computer interaction|human ai collaboration|human ai interaction|user study",
    "众包标注": "crowdsourcing|data annotation|human annotation",
}
BROAD = frozenset({"大语言模型", "深度学习", "机器学习", "神经网络", "自然语言处理", "人工智能"})
# A paper's genre, not its subject. Shown as a topic, never used as a group name.
GENRE = frozenset({"综述"})

_STOP = frozenset("""a an the and or but nor of in on at to for from by with without within into onto over under between among
across through during after before about against via per as than then so if when while where which who whom whose what how why that
this these those it its they them their there here we our us you your he she his her i my is are was were be been being am do does did
done has have had having can could may might must shall should will would not no none also both each either neither such more most much
many few less least several various different other another any all some same own only just even still yet already very too rather quite
however therefore thus hence moreover furthermore whereas although though because since until unless despite towards toward beyond
using used use uses based given including include includes propose proposed proposes present presents presented introduce introduces
introduced show shows shown demonstrate demonstrates achieve achieves achieving improve improves improving improved enable enables
enabling provide provides provided leverage leverages leveraging develop develops developed address addresses addressing explore
explores investigate investigates integrate integrating integrates incorporate incorporating empower empowering enhance enhancing
enhances require requires allow allows make makes making take takes yield yields outperform outperforms lead leads remain remains
often typically specifically significantly effectively recent recently current currently existing previous prior new novel first second
one two three four five i.e e.g et al etc paper papers work works study studies approach approaches method methods result results
experiment experiments extensive state art performance framework frameworks""".split())
# Heads that say nothing on their own, whatever stands in front of them.
_WEAK_HEAD = frozenset("""way ways thing things set sets number numbers range type types kind kinds case cases part parts step steps
problem problems task tasks setting settings aspect aspects example time times level levels point points model models data system
systems analysis overview ability abilities capability capabilities issue issues challenge challenges process processes technique
techniques solution solutions strategy strategies scenario scenarios domain domains field area areas application applications
gain gains improvement improvements accuracy rate rates score scores baseline baselines participants documents patches items""".split())
_WEAK_LEAD = frozenset("""large small high low good better best strong weak complex simple additional general specific particular key
main major important significant critical effective efficient promising powerful popular wide broad diverse multiple single certain
traditional standard common full final overall real potential""".split())
# -ing words that are noun heads. Any other trailing -ing is a dangling verb.
_ING_NOUNS = frozenset("""learning reasoning planning training tuning modeling modelling processing understanding engineering
mining clustering ranking matching parsing embedding encoding decoding sampling scaling forecasting computing monitoring scheduling
programming editing prompting pricing marketing manufacturing sensing tracking routing""".split())
# As the first word these are the verb of a title: "Learning Entity and Relation Embeddings".
_ING_LEADS = frozenset("learning understanding modeling modelling training tracking matching ranking".split())
_ADJECTIVE = re.compile(r"(?:ly|ous|ive|able|ible|ful|less|ical|ional|atic|etic|ured|ated|ized|ised)$")


def _fold(text: str) -> str:
    return " ".join(re.sub(r"[-‐-―_/]+", " ", text.casefold()).split())


def _build() -> dict[str, str]:
    index = {}
    for label, forms in VOCABULARY.items():
        for form in [label, *forms.split("|")]:
            index.setdefault(_fold(form), label)
    return index


INDEX = _build()


@lru_cache(maxsize=1)
def _matcher() -> re.Pattern:
    # Longest spelling first, so "agentic reasoning" wins over "agentic".
    forms = sorted(INDEX, key=len, reverse=True)
    latin = "|".join(re.escape(form) for form in forms if form.isascii())
    cjk = "|".join(re.escape(form) for form in forms if not form.isascii())
    return re.compile(rf"(?<![a-z0-9])(?:{latin})(?![a-z0-9])|(?:{cjk})")


def canonical(term: str) -> str | None:
    """Vocabulary label for one complete term, or None when it is not a known concept."""
    return INDEX.get(_fold(term))


def mentions(title: str) -> list[str]:
    """Known concepts named in a title, without the ones too general to relate anything."""
    found = dict.fromkeys(INDEX[match.group()] for match in _matcher().finditer(_fold(title)))
    return [label for label in found if label not in BROAD | GENRE]


def _phrases(text: str) -> dict[str, int]:
    found: dict[str, int] = {}
    for fragment in re.split(r"[^\w\s\-‐-―]|\n", text):
        run: list[str] = []
        for word in [*re.findall(r"[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*", fragment), ""]:
            if word and word.casefold() not in _STOP:
                run.append(word)
                continue
            phrase = _trim(run)
            run = []
            if phrase:
                found[phrase] = found.get(phrase, 0) + 1
    return found


def _trim(run: list[str]) -> str:
    """Reduce a run of content words to a complete noun phrase of two or three words."""
    words = [word.casefold() for word in run]

    def verbal(word: str) -> bool:
        tail = word.rsplit("-", 1)[-1]
        return tail.endswith("ing") and tail not in _ING_NOUNS

    while words and (words[0] in _WEAK_LEAD or words[0] in _ING_LEADS or words[0].endswith(("ly", "ed")) or verbal(words[0])):
        words.pop(0)
    if not 2 <= len(words) <= 3:
        return ""
    head = words[-1]
    if head in _WEAK_HEAD or verbal(head) or head.endswith("ed") or _ADJECTIVE.search(head) or len(head) < 3:
        return ""
    return " ".join(words)


def extract(title: str, abstract: str | None = None, extra: set[str] | None = None, limit: int = 8) -> list[str]:
    """Ranked concept labels. `extra` holds labels other papers already use; they count
    only when this paper contains them word for word."""
    heading, body = _fold(title), _fold(abstract or "")
    scores: dict[str, float] = {}
    for text, weight, cap in ((heading, 4.0, 1), (body, 1.0, 3)):
        hits: dict[str, int] = {}
        for match in _matcher().finditer(text):
            label = INDEX[match.group()]
            hits[label] = hits.get(label, 0) + 1
        for label, count in hits.items():
            scores[label] = scores.get(label, 0) + weight * min(count, cap)
    for label in extra or ():
        folded = _fold(label)
        if label not in scores and len(folded) > 2 and re.search(rf"(?<![a-z0-9]){re.escape(folded)}(?![a-z0-9])", f"{heading} {body}"):
            scores[label] = 3.0
    known = sorted(scores, key=lambda label: (-scores[label], label))
    # A single mention in the abstract is usually a list of examples, not the subject.
    known = [label for index, label in enumerate(known) if scores[label] > 1 or index < 3]

    in_title, in_body = _phrases(title), _phrases(abstract or "")
    ranked = []
    for phrase in {**in_title, **in_body}:
        # One passing mention in the abstract is not a topic.
        weight = (3 if phrase in in_title else 0) + in_body.get(phrase, 0)
        if weight >= 2 and not _matcher().search(_fold(phrase)):
            ranked.append((-weight, phrase))
    phrases: list[str] = []
    for _, phrase in sorted(ranked):
        if not any(phrase in other or other in phrase for other in phrases):
            phrases.append(phrase)
    room = 2 if len(known) >= 3 else 4
    return [*known[: limit - min(room, len(phrases))], *phrases[:room]][:limit]
