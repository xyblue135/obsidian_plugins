/*
 * xyblue135 · 知识库导航
 * 类型：xyblue135 开源插件
 * 说明：平铺矩形树图浏览白名单目录（默认 00-files-diy-...），元数据读每篇 files/metadata.json。
 *       层级全部同屏铺开：方向（大块 + 角标）→ 小组长（分区 + 角标）→ 技能簇（小色块）。
 *       点任意块只在右侧看详情与代表笔记，不跳页、不重排、不重置视图。
 *       实色块 = 已掌握技能簇，虚线浅块 = 建议学习的新枝节（可开关，每次重扫自动重算）。
 *       纯 DOM 自绘（无第三方图表库、无动画），每块字号按块大小自动适配，名称保证完整显示。
 */
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const obsidian_1 = require("obsidian");

const VIEW_TYPE = "xyblue135-docs-nav-view";

const DEFAULT_SETTINGS = {
    rootFolder: "00-files-diy-files-diy-files-diy-files-diy",
    topTags: 60,
    cooccurMin: 2,
    minDocsPerSkill: 1,
    showLearning: true,      // 是否在矩形树图里显示「建议学习」枝节
    maxLearnPerTrack: 12,    // 每个方向最多显示多少条学习建议
    minGroupClusters: 4,     // 同一小组少于该簇数就并入该方向的「其他」组
    exportDir: "docs-nav-exports", // 导出清单存放目录（库根下，不进 files-diy 白名单）
};

/* viridis 色带（10 个锚点），用于技术深度 0→100 的连续映射 */
const VIRIDIS = [
    [68, 1, 84], [72, 40, 120], [62, 73, 137], [49, 104, 142], [38, 130, 142],
    [31, 158, 137], [53, 183, 121], [110, 206, 88], [181, 222, 43], [253, 231, 37],
];
function depthColor(t) {
    const v = Math.max(0, Math.min(100, t || 0));
    const x = (v / 100) * (VIRIDIS.length - 1);
    const i = Math.min(VIRIDIS.length - 2, Math.floor(x));
    const f = x - i;
    const a = VIRIDIS[i], b = VIRIDIS[i + 1];
    return "rgb(" + Math.round(a[0] + (b[0] - a[0]) * f) + "," + Math.round(a[1] + (b[1] - a[1]) * f) + "," + Math.round(a[2] + (b[2] - a[2]) * f) + ")";
}
function depthColorAlpha(t, op) {
    return depthColor(t).replace("rgb(", "rgba(").replace(")", "," + op + ")");
}

/* ---------------- 技能树 ----------------
 * 方向 → 小组 → 技能簇的分类表、聚合口径与配色全部在本插件内维护，不依赖其它插件；
 * 元数据只读每篇同目录的 files/metadata.json。 */

const TRACK_RULES = [
    ["AI 与大模型", ["llm","ollama","cuda","nvidia","tensorrt","yolo","opencv","pytorch","onnx","rag","agent","deepseek","claude","openai","ai","大模型","推理","显存","ultralytics","modelfile","freellmapi","hermes","提示词","向量","embedding"]],
    ["音视频与流媒体", ["ffmpeg","nvenc","v4l2","jellyfin","sunshine","ndi","h.264","h264","mjpg","speedhq","distroav","家庭影院","直播","视频","音频","串流","推流","sdl2"]],
    ["容器与编排", ["docker","compose","kubernetes","k8s","容器","镜像","podman","cgroup"]],
    ["监控与可观测", ["prometheus","grafana","node-exporter","alertmanager","监控","告警","可观测","exporter"]],
    ["网络与协议", ["网络","ipv6","ipv4","ethtool","ip-link","ip-route","ip-address","ip-rule","iproute2","wireshark","tcpdump","tcp","udp","dns","ssh","tls","http","https","mdns","gso","gro","netstat","路由","软路由","openwrt","padavan","网卡","wifi","端口","抓包","代理","vpn","curl"]],
    ["数据库与存储", ["mysql","mariadb","redis","mongodb","postgresql","sqlite","数据库","sql","nosql","innodb","b+树","持久化","lvm","ssd","存储","ubifs","mtd","nand","fec","jffs","分区","挂载","文件系统","备份","raid"]],
    ["虚拟化与硬件", ["vmware","hyper-v","qemu","虚拟化","pci","pcie","usb","硬件","gpu","mbr","gpt","uefi","bios","legacybios","secure-boot","optimus","gtx","驱动","固件","opkg","initramfs","grub"]],
    ["移动与嵌入式", ["android","adb","scrcpy","嵌入式","路由器","刷机","mtk","arm","交叉编译","ntfy"]],
    ["开发与编程", ["python","java","javascript","typescript","nodejs","npm","maven","jdk","spring","springboot","cmake","编译","git","github","gitlab","编程","脚本","bash","shell","powershell","cmd","awk","grep","sed","正则","pyenv","nvm","pip","mingw","msys2","abi","依赖管理","code","vscode","ide","c++","cpp","golang","rust"]],
    ["DevOps 与交付", ["ansible","cicd","nacos","jenkins","terraform","devops","服务发现","自动化","部署","发布","交付","配置管理","jrraft","微服务"]],
    ["操作系统与内核", ["linux","windows","systemd","内核","root","sudo","apt","path","环境变量","crontab","gdm","lsof","fdisk","权限","进程","ubuntu","debian","centos","双系统","系统救援","utf-8","unicode","locale"]],
    ["排错与运维实践", ["故障排查","故障","排错","问题定位","运维实践","配置实践","debug","troubleshoot","日志","dmesg","排查"]],
    ["安全与权限", ["安全","加密","证书","防火墙","认证","密钥"]],
    ["游戏与兴趣", ["minecraft","游戏","unity","mod","我的世界"]],
];

const TRACK_COLORS = {
    "AI 与大模型": "#c25d86",
    "音视频与流媒体": "#b5893c",
    "容器与编排": "#29a599",
    "监控与可观测": "#c9553d",
    "网络与协议": "#d99a3d",
    "数据库与存储": "#8f6ad6",
    "虚拟化与硬件": "#7f8fa6",
    "移动与嵌入式": "#3f9a6e",
    "开发与编程": "#4a7fc1",
    "DevOps 与交付": "#7a63c4",
    "操作系统与内核": "#5b8def",
    "排错与运维实践": "#e0705d",
    "安全与权限": "#cf6a55",
    "游戏与兴趣": "#4f9ec4",
    "其他与兴趣": "#9aa0a6",
};


/* ---------------- 层级规划：方向 → 小组长（统一分类表） ----------------
 * 每个方向下若干语义小组，每组带关键词；簇名命中关键词即归入对应方向的小组：
 * 最长关键词优先，同长度按表内顺序。未命中落「其他」，簇数过少的小组并入「其他」。
 * 这样同一名称不会因为旧 AI 定级或旧规则被分到不相干的方向。
 */
const TAXONOMY = [["网络与协议",[["协议与端口",["tcp","udp","dns","doh","dot","coredns","http","https","tls","ssl","sni","quic","http/2","http/3","http-post","http-api","http请求","http过滤","http代理","http_proxy","socks5","socks5h","socket","setsockopt","so_reuseport","arp","ndp","mtu","pmtu","crc","fec","端口","端口管理","端口监听","端口绑定","端口11434","5555端口","域名","cname","访问控制","cidr","bind-address","tls握手","dns-over-https","dns-over-tls","dns-01","证书管理","wss","mime类型","get","post","ip","bindv6only","sys-class-net","socket统计","udp关联","udp加密","tcp/ip协议栈","tcpip","协议栈","sniffing"]],["地址与路由",["路由","policyrouting","多网卡","ip-route","ip-rule","iproute2","跃点数","interface-metric","find-netroute","route命令","子网掩码","巨型帧","链路协商","自协商","自动协商","网络切片","网元归属校验","基于服务的架构","通信原理","ipv4","ipv6","双栈","ipv6双栈","ipv6前缀匹配","ipv6地址自动配置","ipv6_v6only","slaac","dhcpv6","ra报文","dhcpv6-pd","dhcp","ddns","静态ip","静态ip配置","静态路由","默认路由","路由表","策略路由","多网卡路由","fwmark","rpdb","net.ipv4.ip_forward","ip转发","地址解析","ip别名","mac地址命名","altname","alternativeNamesPolicy","子接口","网段","局域网访问","netplan","网络配置","网络基础","网络原理","网络参数","网络状态","networking","ad-hoc","路由公告","网络"]],["路由与组网",["无线","wifi","wifi-6","wifi-6e","wifi-7","802.11协议","信道带宽","mimo","无线信道","穿墙性能","天线增益","网卡","无线网卡","以太网","vlan","组播","虚拟网卡","vmware虚拟网卡","网卡命名规则","可预测网络接口命名","网卡重命名","网卡卸载","光模块","sfp","qsfp","sff-8472","ddm","ap模式","软路由","openwrt","padavan","breed","immortalwrt","嵌入式路由","networkmanager","网络机柜","ax210","intel-ax210","cnvio","ch397","cdc_ether","rdma","cxl","多队列","网桥","网卡配置","网络连接","网络共享","高级网络","网络采集","网络吞吐量测试","网络性能","网络接口震荡","网络模型","网络分层","内网"]],["远程与穿透",["ssh","sshd","openssh","scp","远程连接","内网穿透","frp","frpc","frps","隧道","vpn","wireguard","openvpn","easy-rsa","虚拟局域网","cloudflare","cloudflared","cloudflare-tunnel","cpolar","ddns-go","科学上网","代理","clash","clash-verge","yacd","rclone","rclone-mount","远程","remote","端口转发","tcp隧道","frp配置","acme","lets-encrypt","certbot","dns-cloudflare","访问内网","vfs-cache-mode","TUN"]],["抓包与诊断",["ethtool","ip-link","ip-address","ip-neighbor","ip-br","ip-o","ip-d-link","ip-s-link","lspci","netstat","ss","ss网络工具","wireshark","tcpdump","nmap","iperf","iperf3","mtr","ping","ping模块","traceroute","ntttcp","librespeed","tcp流追踪","抓包","协议分析","显示过滤器","丢包","丢包测试","丢包优化","超时参数","超时配置","网络排障","网络故障排除","gso","tso","gro","wake-on-lan","魔术包","promiscuous","allmulti","lower_up","统计计数","metashark","ensp","frr","流量控制","netem","fq_codel","tc","iptables","流量重放","断网","网速","fping","nload","iftop","nethogs","skb","sk_buff","零拷贝","中断合并","ring","低延迟","lo"]],["服务与文件共享",["nginx","apache","tomcat","iis","http服务器","web服务","正向代理","反向代理","代理配置","代理兼容","nfs","smb","samba","webdav","ftp","vsftpd","文件共享","smb共享打印","dav","alist","dlna","upnp","dlna投屏","mdns","投屏","airplay","airplay2","共享打印","nas","家庭存储","http共享","共享","文件传输","腾讯云","域名注册商","dns服务器迁移","dns解析","dns解析记录同步","access-denied错误","file共享","http-server","openresty","caddy","webdav服务"]],["5G 与通信",["5g","4g","5gc","5g核心网","upf","amf","vonr","volte","网元","基站","sason","ran","核心网","承载网","毫米波","天线","射频","lte","nr"]]]],["开发与编程",[["语言与运行时",["python","javascript","typescript","node.js","nodejs","golang","rust","c++","cpp","c#","csharp","c语言","java","jdk","jvm","abi","指针","编译","解释器","kotlin","ruby","php","编程","编程语言","编程语言对比","语法","类型检查","静态类型检查","动态类型检查","边界检查","无边界检查","内存布局","内存泄漏","垃圾回收","智能指针","野指针","段错误","栈","堆","c指针","指针运算","内存直接访问","所有权转移","借用检查","生命周期","闭包","协程","异步","非阻塞异步","多线程","并发","v8引擎","java部署","java编译","多jdk共存","stable-abi","原生模块abi","bitfield","随机访问","dll","pyd","C"]],["Shell 与文本处理",["shell","bash","zsh","dash","fish","awk","sed","grep","cut","sort","cmp","文本处理","正则表达式","正则","管道","管道机制","匿名管道","重定向","shell重定向","子shell","进程替换","heredoc","通配符配置","bashrc","alias","eval","shebang","脚本","shell模块","非交互式shell","shell脚本","debian-start脚本","脚本迁移","fork","文件描述符","pgrep","ps","工作目录","tmux","退出码","stderr","终端","终端执行","命令行","命令行工具","批处理"]],["构建与依赖",["cmake","cmakelists","make","makefile","gnu-make","ninja","msvc","mingw","msys2","gcc","clang","llvm","autotools","configure","pkg-config","cflags","patch","diff","npm","pnpm","yarn","maven","pom","gradle","pip","pyenv","virtualenv","nvm","venv","shims","uv","wheel","pypi","package.json","node_modules","依赖","构建","交叉编译","java_home","环境变量配置","源码编译","编译环境","编译优化","静态链接","动态链接","动态库","静态库","链接库","sccache","rust-cache","软件包","包管理器","版本管理","版本锁定","幽灵依赖","依赖隔离","绿色版python","winpython","虚拟环境","环境隔离","多版本","python虚拟环境","python包安装","pip-install","pip-download","python轮子","wheel包安装","软件降级","卸载","system-site-packages","compile","编译依赖","编译环境知识","--target",".pc文件","Libs"]],["版本与协作",["git","github","gitlab","git-merge","git-reset","git-apply","gitignore","gitattributes","gitbundle","git标签","git分支","git暂存","cherry-pick","stash","release","pullrequest","协作","离线协作","autocrlf","换行符","crlf","lf","提交","分支","githubcli","github-release","action-gh-release","workflow","merge","代码评审","版本控制","svn","p4","gitops","gitclean","main","master","fetch","PAT"]],["编辑器与工具链",["vscode","ide","idea","eclipse","pycharm","编辑器","调试器","gdb","lldb","调试","vscode插件","插件","插件市场","token","tokenizer","unicode","编码","gbk","ascii","utf-8","utf-32","字符集","转义","测试","重构","lint","代码规范","光标","补全","搜索","笔记","工作区","visualstudio","bom","cli","字符编码"]],["数据结构与算法",["红黑树","二叉搜索树","avl树","链表","数组","哈希表","trie","字典树","前缀树","树旋转","自平衡","排序","算法","复杂度","动态规划","递归","分治","队列","bfs","dfs","bst","二叉","中序遍历","avl","cap定理","时间复杂","空间复杂","代码题","leetc","链表栈"]],["应用与框架",["spring","springboot","spring-security","thymeleaf","flask","fastapi","uvicorn","django","streamlit","gradio","tkinter","pyqt","pyside","wxpython","flet","dear-pygui","qt","electron","tauri","webview","react","vue","前端","html5","css","小程序","微服务","网关","token认证","鉴权","rest","restful","api","接口","sdk","跨平台","桌面应用","cors","虚拟列表","web-worker","幂等","verify","幂等性","主线程阻塞","verify=False"]],["编译原理与底层",["编译原理","编译器","词法","语法分析","ast","llvm-ir","ir","链接器","加载器","调用约定","机器码","反编译","符号表","调试符号","汇编","sanitize","闭源二进制模块","模块化编译器","多语言编译器后端","机器码编译","-fsanitize=address"]]]],["操作系统与内核",[["内核与驱动",["内核","linux内核","内核模块","kernel","kmalloc","slab","procon","sysfs","procfs","/proc","sysctl","vm.overcommit_memory","vm.max_map_count","lsmod","modprobe","insmod","rmmod","dkms","udev","udev-rules","device-mapper","块设备","mmap","内存管理","页表","页缓存","中断","软中断","内核态","用户态","系统调用","syscall","namespace","cgroup","cgroup v2","oops","kerneloops","kernel panic","k核心","内核崩溃","内核驱动bug","内核日志","内核参数","lkm","驱动","x11","wayland","gdm","xorg","图形界面","显示服务器","显示管理器","桌面环境","gnome","kde","window manager","窗口管理器","xdg","freedesktop","systemd-logind","logind.conf","x11协议","x11-forwarding","x-window-system","xset","vcxsrv","wayland_display","xdg_session_type","会话","input方法","输入法","输入设备","uhid","uinput","IPC"]],["发行版与包管理",["linux发行版","ubuntu","debian","centos","arch","manjaro","fedora","rhel","kali","openEuler","linuxmint","alpine","apt","apt-get","apt-purge","apt-cacher-ng","apt源","pacman","yum","dnf","pacman源","包管理","dpkg","rpm","snap","flatpak","debian.cnf","proot","chroot","busybox","精简系统","系统镜像","livecd","安装","系统安装","系统重装","恢复","mbr","grub","initramfs","update-initramfs","dracut","plymouth","desktop","桌面","xfce","服务器系统","最小化安装","kickstart","无人值守","pxe","装机","Linux","Linux存储"]],["启动与引导",["启动","开机","boot","grub2","refind","uefi","legacybios","legacy","secure-boot","安全启动","gpt","efi分区","efi启动","esp分区","bcd","bcd错误","bcd修复","bootrec","bootmgfw","系统引导","引导故障","双系统","双系统引导","双系统安装","runlevel","telinit","systemd","systemctl","user服务","服务管理","systemd服务","systemd用户服务","systemd-networkd","systemd-link","systemd.link","systemd-resolved","rc.local","开机启动项","fstab","vfstab","挂载","mount","电源管理","tlp","upower","cpupower","cpufreq","scaling_governor","cpu-cstates","suspend","休眠","睡眠","bios","cmos","电池","电池优化","充电阈值","飞行模式","Inhibitor锁","空闲挂起","bcdedit"]],["权限与账户",["sudo","root","root用户","权限","用户权限","用户权限管理","用户管理","useradd","userdel","usermod","adduser","groupadd","chage","passwd","密码","pam","su","chmod","chown","acl","capabilities","环境变量","path","pythonpath","ld_library_path","export","crontab","cron","定时任务","计划任务","系统服务","进程操作","kill","进程信号","pid","进程管理","ps命令","lsof","fuser","nohup","守护进程","最大化"]],["系统命令与配置",["环境配置","shell配置","powershell","cmd","bat文件","命令","命令与脚本","linux命令","coreutils","xargs","find","here","标准错误","signal","regex","pstree","top","htop","df","df命令","du","ncdu","lsblk","lsblk命令","dd","dd命令","rsync","tar","7-zip","zip","解压","分卷压缩","文件名编码","日期格式","区域设置","locale","lang","lc_all","中文语言包","intl.cpl","glibc-langpack-zh","locale.conf","utf-8-locale","字符编码utf-8","路径修复","时区","Trash-cli","shred","类Unix兼容层","NTP","文件比较","文件命名规范"]],["文件系统与磁盘",["文件系统","ext4","xfs","btrfs","zfs","f2fs","fat32","exfat","ntfs","ntfs3","vfat","squashfs","overlayfs","tmpfs","proc","inode","dentry","swap","swapfile","swapon","swap分区","swap文件","分区","fdisk","parted","blkid","mkfs","fsck","testdisk","ntfsfix","photorec","chkdsk","磁盘","磁盘io","磁盘满","磁盘监测","磁盘页读取","iostat","iotop","nmon","smartctl","smartmontools","smart","硬盘健康","坏道","io性能","读写性能","自动挂载","符号链接解析","UDisks2","FHS","Parity"]],["Windows 与桌面",["windows","win10","win11","win7","winget","wsl","wsl2","wslg","wsl网络配置","windows注册表","注册表","winutil","windows开发环境","windows网络配置","windows音频服务","winfsp","wintogo","winpe","pe","pe引导修复","diskpart","compact-vdisk","uac","webview2","windowspersist","allowinsecureguestauth","microsoft","hyper-v","驱动器","盘符","windows服务","uxtheme","MSI","MSIX","WMI","VBS","ini配置","手动编辑配置"]]]],["数据库与存储",[["MySQL 与关系型",["mysql","mariadb","innodb","b+树","b+tree","b树","b-tree","事务","explain","聚簇索引","二级索引","覆盖索引","主键索引","唯一索引","索引","主从复制","读写分离","数据库备份","dbeaver","rdbms","数据库","慢查询","slow_query","slow_query_log","binlog","log-bin","binary-log","expire-logs-days","mysqldump","my.cnf","skip-grant-tables","mysql用户权限","sql","select","join连接","left-join","where子句","like模糊匹配","递归cte","范围查询","update","触发器","存储过程","redo","undo","mvcc","行锁","表锁","事务隔离","页分裂","自增主键","自增","row_id","全局计数器","数据库迁移","主从","读写","WAL","!includedir","缓冲池","long_query_time","log_queries_not_using_indexes","FTS5"]],["Redis 与缓存",["redis","sentinel","aof","rdb","pubsub","缓存","持久化","appendfsync","redis-py","redis主从","redis配置","缓存穿透","缓存雪崩","缓存击穿","哨兵","cluster","bitmap","hyperloglog","geospatial","BGSAVE","replicaof"]],["文件系统与卷",["lvm","lv","vg","pv","nand","mtd","ubifs","jffs2","nor闪存","nand闪存","nand-flash","只读","只读文件系统","loop设备","联合挂载","bind-mount","逻辑卷","lvm元数据","lvm缩容","文件系统元数据","文件系统类型","文件系统挂载","stor","ssd","hdd","磨损均衡","磨损","硬盘","raid","存储对比","系统备份","配置文件","数据迁移","数据恢复","快照","备份"]],["数据格式与工具",["csv","json","yaml","xml","toml","csv解析","时序数据库","excel","数据","导出","导入","解析","Spark"]]]],["AI 与大模型",[["推理部署与显卡",["cuda","nvcc","cudnn","tensorrt","ollama","vllm","sglang","lmdeploy","gguf","modelfile","llama.cpp","推理","量化","显存","gpu","nvidia","gtx","rtx4060","显存限制","cuda工具包","cuda编译","cudaexecutionprovider","onnxruntime-gpu","nvidia-container-toolkit","nvidia驱动","optimus","nvidia-smi","ngc","compute capability","张量","batch","batching","kv cache","上下文窗口","上下文长度","num_ctx","ollama-api","ollama-serve","ollama命令行","ollama系列","本地大模型部署","本地模型导入","模型转换","模型部署"]],["模型与训练",["pytorch","torch","yolo","ultralytics","onnx","onnx-runtime","目标检测","小目标检测","roi裁剪","nms","anchor-free","cnn","dnn推理","opencv","opencv4","计算机视觉","图像识别","图像预处理","图像处理","工业视觉检测","x-anylabelling","训练","数据集","yolo训练","微调","lora","qlora","蒸馏","梯度","loss","epoch","batch size","backbone","neck","head","tensorboard","wandb","gpu合成","gpu加速","directml","webgpu","模型文件标准","模型对比","模型选型","模型评估","模型蒸馏","torch.onnx.export","X-AnyLabeling","SAM","ModelScope","神经网络交换格式"]],["应用与编排",["rag","agent","hermes","deepseek","langchain","mcp","lancedb","embedding","向量","function calling","检索","重排","评测","rag检索","rag-pipeline","混合检索","向量检索","faiss","bm25","cross-encoder","rerank","语义检索","embedding模型","bge-large","ai-search","ai数据库","知识库","agent-harness","agent-skill","agent身份","agent编排","agent框架","agent-loop","react循环","多轮对话","上下文管理","上下文压缩","上下文裁剪","上下文注入","任务委派","写入审批闸门","记忆","持久记忆","prompt","提示词","系统提示词","llm","llm配置","上下文开关","qwen","qwen2.5","qwen3","claude","openai","api网关","ai-api网关","模型聚合网关","freellmapi","openai兼容","openai兼容接口","openai兼容api","think","reasoning_effort","流式响应","sse","sse流式渲染","工具调用","skill","skills","skill.md","skill自进化","子代理","workbuddy2api","模型路由","账号池轮转","模型并发加载","多模型配置","负载均衡","AI","dsh","Codex","SOUL.md","MEMORY.md","Cordis","按需加载","HyDE","Semantic-Chunking","用户画像","Open-WebUI"]],["编译与底层部署",["cu","依赖管理","cdn","sqlite","源码编译依赖","编译坑","msvr","模块化编译器架构","静态链接库","dll动态库"]],["AI 排障与杂项",["排障","故障转移","中文乱码","视频转码","sdl2","fallback","timeout","限流","重试","token计数","token优化","clip","clipboard","version"]]]],["音视频与流媒体",[["编码与转码",["ffmpeg","ffplay","ffprobe","nvenc","qsv","h265","h.264","h264","hevc","av1","av2","mjpg","mpeg","speedhq","视频编码","vmaf","编码标准","开源视频编码","硬件编码","硬件编码支持","硬件加速","硬件加速编码","硬件加速转码","视频编码器","码率转码","libx264","libx265","svt-av1","vaapi","d3d11va","dxva2","实时编码","转码","x264","x265","yuv","yuv-4:2:2","yuyv","yuy2","像素格式","码率","帧率","gop","关键帧","比特率","crf","cqp","ffmpeg-builds","media-encoder","amd","intel arc","CodecSDK","高通Codec2"]],["串流与投屏",["sunshine","ndi","distroav","rtsp","rtmp","家庭影院","游戏串流","虚拟显示器","串流","推流","直播","obs","obs直播","obs-录屏","hls","webrtc","gameStream","moonlight","miracast","60ghz毫米波投屏","scrcpy","adbscreen","vnc","远程桌面","apollo","串流主机","跟手","Distro"]],["采集与压缩",["采集卡","采集","v4l2","v4l2-ctl","摄像头","mjpeg","视频采集","视频分帧","抓帧","关键帧复制","压缩","硬解","软解","解码","rtsp-camera","usb采集卡","hdmi采集","remote-microphone","手机摄像头","虚拟摄像头"]],["音频与处理",["音频","audio","麦克风","降噪","声卡","pulseaudio","pipewire","alsa","ffmpeg滤镜","滤镜","均衡器","混音","重采样","采样率","分轨","asr","tts","stt","语音","变声","音效","voicemeeter","vst","reaplugs","reaComp","reaGate","reaEQ","obs滤镜","音频设备","虚拟音频","设备控制权冲突","JBL3500","IndexTTS2","IndexTTS2-SonicVale","TTF","Womic","Iriun","Soundit"]],["字幕与格式",["字幕","srt","ass","webvtt","lrc","mkv","mp4","aac","opus","flac","字幕格式","字幕渲染","字幕清洗","封装","remux","容器格式","hdr","hdr-metadata","色彩","色彩空间","gamma","色彩管理","杜比","dts","视频压缩"]],["媒体库与整理",["jellyfin","emby","plex","媒体库","刮削","tinyMediaManager","TMDB","nfo","kodi","影视","番剧","整理","重命名"]],["图形与桌面显示",["opengl","vulkan","directx","d3d","dxgi","dxgi桌面复制","nvfbc","显示器","edid","显示模式","hdmi","dp","type-c-dp-alt-mode","hpd热插拔","垂直同步","画面撕裂","g-sync","freesync","帧生成","独占全屏","rtss","锁帧","1%low","帧时间","240hz","媒体播放","hdr播放","SudoVDA","DXGI-Desktop-Duplication","DPI","VKMS","ZakoVDD","Zako-Direct","Dummy-Plug","坐标系转换","Letterbox","物体移除"]]]],["容器与编排",[["Docker 核心",["docker","dockerfile","docker-compose","docker-run","docker-ps","docker-build","docker desktop","udocker","dockerd","docker镜像","docker镜像加速","docker-hub","compose","docker-internal","docker数据卷","docker挂载","docker监控","docker部署","docker-host网络","容器","镜像","镜像源","pip镜像源","镜像仓库","harbor","docker-cleanup","docker volume"]],["编排与集群",["kubernetes","k8s","k8s调度","调度","pod","deployment","service","ingress","helm","kustomize","etcd","operator","cri","containerd","crictl","cni","calico","flannel","rancher","kubectl","k3s","容器编排","编排","sidecar","rollout","daemonset","statefulset","Portainer"]],["仓库与构建",["多阶段","hanlp","registry","docker-buildx","buildkit","镜像加速器","trx镜像","docker镜像加速器","容器化","打包镜像","容器镜像","docker save","docker load","docker commit"]],["网络与存储卷",["host网络","bridge网络","overlay网络","docker0","容器网络","docker-compose网络","网络命名空间","veth","port映射","端口映射","volume","数据卷","volume挂载","docker卷","容器持久化","数据持久化","挂载卷"]]]],["监控与可观测",[["Prometheus 生态",["prometheus","promql","prometheus-tsdb","prometheus配置","prometheus联邦","prometheus告警","alertmanager","alert","node-exporter","exporter","pushgateway","scrape_configs","remote_write","rules","tsdb","metrics","指标暴露","指标采集","指标推送","Label-Values"]],["可视化与告警",["grafana","dashboard","ashboard","面板","可视化","loki","promtail","elk","elasticsearch","kibana","logstash","jaeger","tempo","zipkin","链路追踪","tracing","告警","通知","ntfy","告警收敛","监控告警","大屏"]],["采集与指标",["monitor","监控","监控平台","网络连接监控","指标","cadvisor","blackbox","synthetic","uptime","uptime-kuma","probe","探针","icmp探测","http探测","tcp探测","端口探测","curl","系统监控","性能监控","性能分析","perf","sar","vmstat","dstat","tcptop","ebpf","bcc","bpftrace","lm-sensors"]],["日志与排障",["日志","journal","journalctl","dmesg","syslog","rsyslog","logrotate","日志系统","日志收集","日志分析","日志平台","全链路","可观测","observability","opentelemetry","otel","trace","span","logs"]],["SLO 与容量",["slo","sli","sla","容量规划","峰值预测","扩容","压测","基准测试","性能测试","bench","吞吐","qps","tps","尾延迟","p99","latency"]]]],["DevOps 与交付",[["CI/CD 与流水线",["cicd","ci/cd","jenkins","gitlab-ci","github actions","argocd","argo","tekton","drone","codepipeline","流水线","pipeline","构建流水线","持续集成","持续交付","自动化构建","发布","发布流程","灰度","蓝绿","滚动发布","回滚","部署","自动化部署","部署流程","版本发布","github platform"]],["配置与自动化",["ansible","playbook","inventory","jinja2","role","ansible-vault","terraform","pulumi","cloud-init","saltstack","puppet","chef","配置管理","自动化","基础设施即代码","iac","运维自动化","脚本自动化","批量执行","批量运维","运维实践","CockpitTools","Cockpit","运维","command模块"]],["服务发现与配置中心",["nacos","consul","zookeeper","jraft","eureka","服务发现","注册中心","服务注册发现","配置中心","配置下发","raft","raft算法","选主","一致性","主节点发现"]],["网关与代理",["haproxy","envoy","traefik","apisix","kong","lvs","keepalived","proxy","tunnel","旁路部署"]],["制品与发布",["nexus","artifactory","制品库","maven仓库","npm仓库","版本号","changelog","release note","semver","打包","发布包"]]]],["虚拟化与硬件",[["虚拟化与虚拟机",["vmware","virtualbox","qemu","kvm","virt-manager","libvirt","virtio","virsh","esxi","pve","proxmox","xen","qemu-user-static","虚拟化","虚拟机","hypervisor","嵌套虚拟化","虚拟化冲突","gpu直通","vfio","pci直通","sr-iov","虚拟磁盘","vmdk","vhdx","vhd","qcow2","raw","vdi","虚拟硬盘","虚拟磁盘缩容","虚拟磁盘映像"]],["CPU 与内存",["cpu","cpu频率","核心","超线程","睿频","x86","arm","mips","loongarch","riscv","指令集","avx","numa","内存","内存超频","内存条","ddr","ecc","内存容量","内存频率","xmp","主板","acpi","芯片组","总线","fsb"]],["显卡与加速",["rtx","amd显卡","intel显卡","核显","独显","nvidia控制面板","显卡驱动","nvdec","nouveau","显卡","驱动安装","驱动卸载","mesa","dri","/dev/dri","direct rendering","GTX1650Ti"]],["存储与接口",["usb","usb3","usb4","usb-c","type-c","type-c扩展坞","pcie","pci","pciutils","nvme","sata","ahci","ncq","scsi","sas","机械硬盘","固态硬盘","m.2","msata","u盘","移动硬盘","硬盘盒","转接卡","pcie转nvme","pcie-aspm","pcie链路","pcie拓扑","xhc","ehci","xhci","热插拔"]],["引导与固件",["uefi boot","efi启动分区","固件","固件解包","刷机","刷写","bios模拟uefi","duet","bios升级","uefi驱动","ipmi","bmc","tpm","安全芯片","bootloader"]],["外设与显示",["屏幕","打印机","打印","扫描仪","键鼠","键盘","鼠标","音箱","耳机","扩展坞","hub","docking","外设","显示输出","vga","dvi","升降屏","显示器面板","刷新率","分辨率","EPSON-L3250","DeviceDesc"]],["硬件与兼容",["硬件","硬件防篡改","旧电脑","旧电脑硬件"]]]],["移动与嵌入式",[["Android 与调试",["android","adb","adb调试","adb权限","无线调试","android-shell","android-studio","android-sdk","android-emulator","shizuku","termux","apk","apk签名","gradle-wrapper","fastboot","recovery","magisk","root管理","xposed","lsposed","android14","android-4.4","/android/data","开发者模式","自动adb","auto.js","无障碍服务","AOA","输入模式","OTG","AutoJS","pm-disable-user","应用冻结"]],["嵌入式与单片机",["esp32","esp32-s3","stm32","单片机","嵌入式","mcu","arduino","树莓派","jetson","gpio","串口","uart","i2c","spi","opkg","entware","xip","mtd_nand","嵌入式linux","buildroot","yocto","ROS","Flash","IPK","Mekanism"]],["手机与 IoT",["手机","旧手机","podroid","kernelSu","真我","一加","小米","iphone","ios","harmony","鸿蒙","智能家居","homeassistant","mqtt","esphome","zigbee","蓝牙","ble","nfc","gps","定位","传感器","飞控","无人机"]],["移动网络与连接",["热点","tethering","usb网络共享","无线adb","kde-connect","手机投屏","android-wifi"]]]],["安全与权限",[["证书与 TLS",["证书","证书续期","证书自动续期","ssl证书","自签名证书","自签证书","ca签发证书","证书校验","sni伪装","ech","clienthello","x.509","openssl","ca","pki","ssl卸载","国际证书","国密","Let's-Encrypt"]],["认证与授权",["认证","多因素认证","2fa","mfa","oauth","oauth2","oidc","pkce","jwt","access token","refresh token","授权","授权码模式","授权劫持","公钥认证","密钥","凭据管理","ssh密钥","ed25519","密码策略","密码破解","hashcat","john","用户认证","单点登录","sso","rbac","权限模型","unix-socket认证","kms","kms/drm","drm"]],["系统与网络安全",["防火墙","nftables","firewalld","ufw","fail2ban","ids","ips","waf","ddos","dos","csrf","csrf防护","xss","sql注入","web安全","渗透","metasploit","burp","抓包分析","端口扫描","暴力破解","堡垒机","审计","全量运维审计","运维安全审计","4a统一安全管控平台","安全审计","cat","sha","md5","md5校验","哈希","签名校验","校验和","完整性","数据安全","隐私","脱敏","加密","解密","对称加密","非对称","aes","rsa","des","sm2","sm4","安全","网络安全","SA","NSA","binwalk","TenProtect"]],["系统加固与权限",["selinux","apparmor","强制访问控制","安全上下文","semanage","setenforce","权限提升","提权","sudo权限","sudoers","root权限","suid","sgid","seccomp","保护","加固","漏洞","cve","补丁","安全更新","安全基线","等级保护","等保","尽职","root检测","反调试","LUKS","BitLocker"]],["安全运维",["安全工具","扫描","漏洞扫描","基线","合规","审计日志","入侵检测","应急响应","取证","edr","hids","vpn认证","零信任","mtls","双向认证","证书轮换","密钥轮换","secrets","keychain","vault","权限审计"]]]],["排错与运维实践",[["故障排查方法论",["故障排查","故障","排错","排查","问题定位","troubleshoot","debug","调优","定位思路","排查思路","故障树","二分法","监控排查","复盘","故障演练","故障分级","阈值","阈值分级","应急预案","runbook","重大活动保障","巡检","巡检体系","配置实践","自检"]],["诊断工具",["strace","ltrace","sysrq","kdump","crash","vmcore","abrt","coredump","tcpdump抓包","分析工具","诊断工具","pidstat","mpstat","ftrace","trace-cmd","bpftool"]],["系统恢复与救援",["系统救援","救援模式","单用户","init=/bin/bash","liveusb","系统恢复","引导修复","mbr修复","grub救援","重置密码","密码重置","物理迁移系统","Ventoy","iVentoy"]],["容量与性能",["性能","性能优化","瓶颈","优化","扩容决策","容量","容量按需","基准","对比","指标分级","资源管理","高可用","ha","灾备","容灾","备份策略","告警风暴"]]]],["游戏与兴趣",[["游戏与联机",["游戏","minecraft","我的世界","forge","neoforge","fabric","mod","模组","rcon","游戏服务器","开服","帕鲁","palworld","三角洲","三角洲行动","unity","虚幻引擎","unreal","游戏开发","shader","着色器","Chunky"]],["游戏优化与外设",["dlss","fsr","xess","显卡设置","游戏外设","手柄","宏","kmbox","vjoy","vigembus","串流游戏","xbox","ps5","switch","模拟器","yuzu","ryujinx","rpcs3","pcsx2"]],["影音与创作",["剪映","pr","premiere","达芬奇","davinci","aftereffects","ae","ae描边","图层样式","photoshop","ai绘图","illustrator","矢量图","位图","图像临摹","平面跟踪","遮罩跟踪","仿制图章","内容识别填充","污点修复","素材","剪辑","视频剪辑","音频创作","编曲","宿主","Adobe","CreativeCloud","GenP","移除工具","修补工具","矩形工具","SVG","FaceFusionFree"]],["办公与效率",["office","word","wps","pdf","erp","waline","hexo","博客","评论系统","markdown","笔记软件","obsidian","notion","everything","utools","快捷启动","浏览器","chrome","edge","扩展","脚本工具","效率","自动化工具","iLink-Bot","微信接入","微信","多设备","多设备分流","Giscus","Ruffle"]]]],["其他与兴趣",[["杂项工具",["archive","winrar","bandizip","idm","aria2","迅雷","下载","qbit","bt","种子","pt","magnet","bitTorrent","下载工具","工具集","工具白名单","绿色版软件","AscoData","雹"]],["文档与记录",["概念","概念辨析","架构","学习路线","技术对比","参数对照","版本对比","选型","方案对比","版本兼容"]]]]];
let _TAX_IDX = null;
function taxIndex() {
    if (_TAX_IDX) return _TAX_IDX;
    const idx = [];
    TAXONOMY.forEach((entry, ti) => {
        const track = entry[0], groups = entry[1];
        groups.forEach((g, gi) => {
            const group = g[0], kws = g[1];
            for (const kw of kws) {
                const k = mergeKeyOf(kw);
                if (k) idx.push({ k, track, group, ti, gi });
            }
        });
    });
    idx.sort((a, b) => (b.k.length - a.k.length) || (a.ti - b.ti) || (a.gi - b.gi));
    _TAX_IDX = idx;
    return idx;
}
function classifyCluster(name) {
    const raw = String(name == null ? "" : name).toLowerCase();
    const norm = mergeKeyOf(name);
    if (!norm) return null;
    const tokens = raw.split(/[^a-z0-9]+/).filter(Boolean);
    let best = null, bestScore = -1e9;
    for (const e of taxIndex()) {
        const k = e.k;
        let hit = false;
        if (/[\u4e00-\u9fff]/.test(k)) hit = norm.indexOf(k) >= 0;
        else if (k.length >= 4) hit = norm.indexOf(k) >= 0;
        else hit = (norm === k) || tokens.indexOf(k) >= 0;
        if (hit) {
            const score = k.length * 10 - e.ti * 0.1 - e.gi * 0.001;
            if (score > bestScore) { bestScore = score; best = e; }
        }
    }
    return best ? { track: best.track, group: best.group } : null;
}
/* 簇列表 → 方向 → 小组（按篇数排序；过小的组并入该方向「其他」） */
function buildTaxonomyTree(clusters, settings) {
    const minGroup = Math.max(1, Number(settings && settings.minGroupClusters) || 4);
    const trackMap = new Map();
    for (const c of clusters) {
        const cls = c._cls || classifyCluster(c.name) || { track: "其他与兴趣", group: "其他" };
        c._cls = cls;
        if (!c.track) c.track = cls.track;
        if (!c.group) c.group = cls.group;
        let t = trackMap.get(cls.track);
        if (!t) { t = { name: cls.track, groups: new Map(), count: 0, clusterCount: 0 }; trackMap.set(cls.track, t); }
        let g = t.groups.get(cls.group);
        if (!g) { g = { name: cls.group, clusters: [], count: 0 }; t.groups.set(cls.group, g); }
        g.clusters.push(c); g.count += c.count;
        t.count += c.count; t.clusterCount++;
    }
    const tracks = [];
    for (const t of trackMap.values()) {
        let groups = [...t.groups.values()];
        const small = groups.filter((g) => g.name !== "其他" && g.clusters.length < minGroup);
        if (small.length && groups.length > 1) {
            const restClusters = [];
            for (const g of small) restClusters.push(...g.clusters);
            groups = groups.filter((g) => small.indexOf(g) < 0);
            const merged = groups.find((g) => g.name === "其他");
            if (merged) merged.clusters = merged.clusters.concat(restClusters);
            else groups.push({ name: "其他", clusters: restClusters, count: 0 });
        }
        for (const g of groups) {
            g.clusters.sort((a, b) => b.count - a.count || b.avgDepth - a.avgDepth);
            g.count = g.clusters.reduce((a, c) => a + c.count, 0);
        }
        groups.sort((a, b) => b.count - a.count || b.clusters.length - a.clusters.length);
        t.groups = groups;
        tracks.push(t);
    }
    tracks.sort((a, b) => b.count - a.count);
    return tracks;
}

/* ---------------- 学习树：按方向预置的进阶技能图谱 ----------------
 * 每次「重新扫描」时，把图谱里尚未出现在已完成笔记标签中的技能挑出来，
 * 作为「建议学习」枝节挂到对应方向下；学会了（写了笔记并标记完成）就自动移出，
 * 并随已掌握技能长出新建议。全离线，不依赖网关。
 * 每项：[技能名, 一句推荐理由, 关联的前置技能关键词(用 | 分隔，可空)]
 */
const LEARN_CATALOG = {
    "AI 与大模型": [
        ["vLLM 推理加速", "PagedAttention 提升本地高并发吞吐", "ollama|cuda|显存"],
        ["LoRA / QLoRA 微调", "低显存给模型注入领域能力", "pytorch|cuda|显卡"],
        ["GGUF 量化", "CPU/混合推理压缩模型体积", "ollama|modelfile|显存"],
        ["Function Calling", "让模型调用外部工具与脚本", "agent|openai|deepseek"],
        ["RAG 混合检索", "关键词+向量并重，减少漏召回", "rag|向量|embedding"],
        ["Rerank 重排", "精排候选，显著提升问答准确率", "rag|embedding"],
        ["Agent 编排框架", "多步任务拆解与工具链编排", "agent|mcp"],
        ["Embedding 模型选型", "按中文场景挑合适向量维度", "向量|embedding|rag"],
        ["Eval 评测集", "用可复现指标衡量提示词与模型", "提示词|rag"],
        ["TensorRT-LLM", "NVIDIA 卡上极致推理优化", "tensorrt|nvidia|cuda"],
        ["多模态 VLM", "图片/视频理解接入本地流程", "yolo|opencv|llm"],
        ["KV Cache 优化", "长上下文降显存与提速", "显存|推理|cuda"],
        ["提示词工程进阶", "结构化输出与少样本稳定调用", "提示词|deepseek"],
        ["模型蒸馏", "大模型能力迁移到小模型", "推理|pytorch"],
    ],
    "音视频与流媒体": [
        ["H.265 / HEVC 编码", "同画质更省带宽与存储", "ffmpeg|h.264|视频", "h265|h.265|hevc"],
        ["AV1 编码", "开源免版税，压缩率更高", "ffmpeg|nvenc|视频", "av1"],
        ["FFmpeg 滤镜链", "裁剪/水印/转场/变速组合", "ffmpeg|视频"],
        ["音画同步与帧率对齐", "解决串流/转码的漂移卡顿", "ffmpeg|直播|串流"],
        ["NVDEC / VAAPI 硬解", "用显卡解码降低 CPU 占用", "nvenc|ffmpeg|gpu"],
        ["RTMP / WebRTC 推流", "低延迟直播与互动推流", "直播|推流|sunshine"],
        ["HLS / DASH 切片", "自适应码率点播分发", "视频|ffmpeg|jellyfin"],
        ["色彩空间与 HDR", "BT.709/2020、色调映射", "视频|ffmpeg|h.264"],
        ["Sunshine / Moonlight 调优", "内网远程串流低延迟配置", "sunshine|串流|nvenc"],
        ["音频重采样与混音", "多路音轨合并与采样率统一", "音频|ffmpeg|obs"],
    ],
    "容器与编排": [
        ["Kubernetes 调度与 Operator", "声明式编排有状态服务", "docker|k8s|容器"],
        ["Helm Chart", "模板化打包与版本化发布", "k8s|docker|部署"],
        ["容器网络 CNI", "跨主机 Pod 通信与网络策略", "k8s|网络|容器"],
        ["Docker 多阶段构建", "大幅缩小最终镜像体积", "docker|镜像|dockerfile"],
        ["rootless 容器", "非 root 运行降低逃逸风险", "docker|podman|cgroup"],
        ["cgroup v2 资源限制", "精确约束 CPU/内存/IO", "cgroup|docker|linux"],
        ["Harbor 私有仓库", "自建镜像仓库与漏洞扫描", "docker|镜像|部署"],
        ["Compose 编排进阶", "多服务依赖、健康检查与滚动", "compose|docker"],
        ["CSI 持久化存储", "容器数据卷与动态供给", "k8s|存储|lvm"],
        ["容器安全 seccomp", "收紧系统调用面", "docker|安全|容器"],
    ],
    "监控与可观测": [
        ["PromQL 进阶", "速率/分位数/预测查询", "prometheus|监控"],
        ["Grafana 告警规则", "多级阈值与告警模板", "grafana|prometheus|告警"],
        ["Loki 日志聚合", "轻量级日志检索与标签索引", "监控|日志|告警"],
        ["OpenTelemetry 链路追踪", "跨服务调用链统一埋点", "监控|微服务|可观测"],
        ["eBPF 观测", "无侵入追踪内核与网络行为", "内核|linux|监控"],
        ["Alertmanager 抑制与静默", "降噪、聚合与升级路由", "alertmanager|告警"],
        ["blackbox_exporter 拨测", "外部探测 HTTP/TCP/SSL 可用性", "prometheus|监控|http"],
        ["Golden Signals 仪表盘", "延迟/流量/错误/饱和度四指标", "grafana|监控"],
    ],
    "网络与协议": [
        ["BGP 动态路由", "多线路自治与故障自动切换", "路由|软路由|openwrt"],
        ["IPv6 部署与过渡", "双栈、NAT64/DNS64 配置", "ipv6|ipv4|网络"],
        ["WireGuard VPN", "轻量高性能加密隧道", "vpn|网络|代理"],
        ["nftables 进阶", "替代 iptables 的新包过滤框架", "防火墙|网络|端口"],
        ["VLAN 与网桥", "二层隔离与 trunk 汇聚", "网络|网卡|软路由"],
        ["TCP 拥塞控制调优", "BBR/CUBIC 应对高延迟丢包", "tcp|网络|抓包"],
        ["DNS 缓存与 DoH", "加速解析并加密查询", "dns|网络|代理"],
        ["OpenWrt 二次开发", "定制固件、包与启动脚本", "openwrt|路由器|刷机"],
        ["多拨与负载均衡", "带宽叠加与策略路由", "路由|软路由|网络"],
        ["TCP 重传抓包分析", "用时序判断丢包与乱序", "tcpdump|wireshark|抓包|tcp"],
        ["802.11ax Wi-Fi 调优", "信道/频宽/MU-MIMO 优化", "wifi|网卡|网络"],
        ["代理分流策略", "按域名/IP 精细分流", "代理|vpn|网络"],
    ],
    "数据库与存储": [
        ["MySQL 索引与执行计划", "EXPLAIN 定位慢查询", "mysql|sql|数据库"],
        ["InnoDB 事务与锁", "隔离级别、间隙锁与死锁排查", "mysql|innodb|数据库"],
        ["主从复制与读写分离", "高可用与负载分摊", "mysql|数据库|备份"],
        ["Redis 持久化与集群", "RDB/AOF 与哨兵/Cluster", "redis|数据库|持久化"],
        ["PostgreSQL WAL 与 MVCC", "理解事务日志与并发控制", "postgresql|数据库|sql"],
        ["B+树与 LSM 树", "索引结构与写放大权衡", "b+树|数据库|存储"],
        ["ZFS / Btrfs 快照", "写时复制、校验与回滚", "文件系统|存储|备份"],
        ["LVM 精简卷与快照", "弹性扩容与在线快照", "lvm|分区|存储"],
        ["RAID 级别与重建", "冗余、性能与坏盘恢复", "raid|ssd|存储"],
        ["XFS / ext4 挂载调优", "日志、bar 与 IO 调度选择", "文件系统|挂载|存储"],
        ["xtrabackup 热备", "不停机备份与增量恢复", "mysql|备份|数据库"],
    ],
    "虚拟化与硬件": [
        ["KVM / QEMU virtio 优化", "半虚拟化 IO 提升性能", "qemu|虚拟化|kvm"],
        ["PCIe 直通 VFIO", "把显卡/网卡直挂虚拟机", "pci|pcie|虚拟化|gpu"],
        ["SR-IOV 单根虚拟化", "网卡硬件级多虚拟功能", "pcie|网卡|虚拟化"],
        ["UEFI / Secure Boot", "安全启动与引导链校验", "uefi|bios|secure-boot"],
        ["GRUB 定制与救援", "多系统引导与内核参数", "grub|initramfs|双系统"],
        ["NUMA 亲和性", "跨路 CPU 内存访问优化", "虚拟化|gpu|内核"],
        ["vGPU 显卡拆分", "一张卡切给多虚拟机", "gpu|虚拟化|nvidia"],
        ["ACPI 与电源管理", "休眠/唤醒与设备电源状态", "bios|硬件|linux"],
        ["OPKG 固件包定制", "给嵌入式发行版打包", "opkg|固件|刷机"],
        ["initramfs 调试", "早期启动阶段排错", "initramfs|grub|内核"],
    ],
    "移动与嵌入式": [
        ["ARM 交叉编译工具链", "在 x86 上构建 ARM 程序", "arm|交叉编译|嵌入式"],
        ["设备树 DTS", "描述硬件外设与资源", "arm|嵌入式|内核"],
        ["U-Boot 引导流程", " bootloader Stage1/2 与环境变量", "刷机|固件|嵌入式"],
        ["Buildroot / Yocto", "定制精简嵌入式 Linux 发行版", "嵌入式|交叉编译|linux"],
        ["ADB 调试进阶", "无线调试、日志与端口转发", "adb|android"],
        ["Scrcpy 投屏调优", "分辨率/码率/音频转发", "scrcpy|adb|android"],
        ["OpenWrt 包开发", "Makefile 与 ipk 打包", "openwrt|opkg|路由器"],
        ["串口 UART 调试", "波特率与内核控制台 rescue", "嵌入式|路由器|固件"],
        ["GPIO / I2C / SPI", "外设总线驱动与设备节点", "嵌入式|arm|硬件"],
    ],
    "开发与编程": [
        ["Rust 所有权与异步", "内存安全与 Tokio 并发", "rust|编程|c++"],
        ["Go 并发模型", "goroutine/channel 与调度", "golang|编程|并发"],
        ["Python asyncio 与性能剖析", "异步 IO 与 cProfile/py-spy", "python|脚本|编程"],
        ["TypeScript 类型系统", "泛型/条件类型与工程化", "typescript|javascript|nodejs"],
        ["Git 高级工作流", "rebase/worktree/bisect 实操", "git|github|gitlab"],
        ["CMake 跨平台构建", "依赖管理与工具链配置", "cmake|编译|c++"],
        ["单元测试与 TDD", "pytest/jest 与覆盖率", "python|java|编程"],
        ["SQL 优化", "索引、连接与执行计划", "sql|数据库|mysql"],
        ["正则进阶", "回溯控制与分组断言", "正则|grep|sed|awk"],
        ["打包与分发", "PyInstaller/npm/pkg 跨平台", "python|nodejs|pip|npm"],
    ],
    "DevOps 与交付": [
        ["Terraform IaC", "声明式编排云与本地资源", "terraform|自动化|部署"],
        ["Ansible Role 编排", "可复用 playbook 与幂等", "ansible|自动化|配置管理"],
        ["GitLab CI 流水线", "阶段、缓存与制品管理", "gitlab|cicd|jenkins"],
        ["Nacos 配置中心", "动态配置与服务发现", "nacos|服务发现|微服务"],
        ["灰度与蓝绿发布", "零停机切换与快速回滚", "部署|发布|cicd"],
        ["ArgoCD GitOps", "Git 为单一真相的持续交付", "k8s|cicd|部署"],
        ["Istio 服务网格", "流量治理、熔断与 mTLS", "微服务|k8s|服务发现"],
        ["Vault 密钥管理", "动态凭据与密钥轮换", "密钥|安全|配置管理"],
    ],
    "操作系统与内核": [
        ["systemd unit 与 timer", "服务依赖、重启策略与定时", "systemd|linux|进程"],
        ["Linux 命名空间与 cgroup", "容器底层隔离原理", "内核|cgroup|容器|linux"],
        ["内核模块编译", "Makefile 与 insmod/modprobe", "内核|linux|驱动"],
        ["perf 性能分析", "火焰图定位 CPU/缓存热点", "内核|进程|linux"],
        ["eBPF / bpftrace", "动态追踪内核与用户态", "内核|dmesg|linux"],
        ["strace / ltrace", "系统调用与库调用排错", "进程|debug|排错"],
        ["内存管理与 OOM", "页回收、swap 与 OOM killer", "内核|linux|进程"],
        ["crontab vs systemd timer", "定时任务日志与失败告警", "crontab|systemd|linux"],
        ["Locale 与 Unicode", "编码、字体与区域设置", "utf-8|unicode|locale"],
        ["双系统引导修复", "ESP 分区与 efibootmgr", "双系统|grub|uefi"],
    ],
    "排错与运维实践": [
        ["dmesg 与内核日志分析", "从环缓冲定位硬件/驱动异常", "dmesg|日志|内核"],
        ["journald / syslog 排错", "按单元、优先级检索日志", "日志|systemd|排错"],
        ["gdb 分析核心转储", "coredump 回溯崩溃现场", "debug|进程|排错"],
        ["性能瓶颈定位方法论", "CPU/IO/内存/网络逐层排除", "排错|故障排查|运维实践"],
        ["sar / iostat / vmstat", "历史与实时系统指标解读", "监控|排错|故障排查"],
        ["故障复盘 SOP", "时间线、根因与防复发", "故障排查|运维实践"],
        ["应急预案与回滚", "变更前的可回退设计", "部署|故障|运维实践"],
    ],
    "安全与权限": [
        ["SSH 密钥与加固", "禁用密码登录、跳板与端口", "ssh|密钥|安全"],
        ["TLS 证书与 ACME", "自动签发与续期 HTTPS", "tls|证书|https"],
        ["SELinux / AppArmor", "强制访问控制排错", "安全|权限|linux"],
        ["sudoers 精细授权", "最小权限与免密审计", "sudo|权限|root"],
        ["fail2ban 防暴破", "按日志自动封禁来源 IP", "防火墙|安全|ssh"],
        ["GPG 加密与签名", "文件加密与提交签名", "加密|密钥|安全"],
        ["auditd 审计", "文件与系统调用行为留痕", "安全|权限|日志"],
        ["mTLS 双向认证", "服务间零信任身份验证", "tls|证书|微服务"],
    ],
    "游戏与兴趣": [
        ["Minecraft 服务端与插件", " Bukkit/Fabric 服搭建与性能", "minecraft|游戏|mod"],
        ["Unity 脚本与 Shader", "C# 逻辑与渲染效果", "unity|游戏"],
        ["Mod 开发", "反混淆、资源替换与适配", "minecraft|mod|游戏"],
        ["游戏服性能调优", "JVM/ tick / 世界裁剪", "minecraft|游戏|java"],
    ],
};

/* 根据已完成技能簇，生成尚未掌握的建议学习枝节；每次扫描自动重算 */
function buildLearnSuggestions(clusters, settings) {
    const known = new Set();
    for (const c of clusters) {
        known.add(mergeKeyOf(c.name));
        for (const d of c.docs || []) {
            for (const t of d.t || []) known.add(mergeKeyOf(t));
        }
    }
    const maxPer = Math.max(1, Number(settings.maxLearnPerTrack) || 12);
    const items = [];
    const byTrack = new Map();
    for (const track of Object.keys(LEARN_CATALOG)) {
        const bucket = [];
        for (const [name, why, prereqStr, aliasStr] of LEARN_CATALOG[track]) {
            if (known.has(mergeKeyOf(name))) continue; // 已掌握，不再建议
            /* 可选第 4 项 = 别名（| 分隔）：建议项全名和已有标签写法不同但其实是同一技术时（如「AV1 编码」vs 标签 AV1），
             * 任一别名已在标签/簇名里出现也算已掌握，不再建议。 */
            if (aliasStr && String(aliasStr).split("|").some((x) => { const k = mergeKeyOf(x); return k && known.has(k); })) continue;
            const prereq = String(prereqStr || "").split("|").map(mergeKeyOf).filter(Boolean);
            const related = [];
            for (const c of clusters) {
                if (related.length >= 3) break;
                const k = mergeKeyOf(c.name);
                if (prereq.includes(k) || prereq.some((p) => p.length >= 3 && k.length >= 3 && (k.includes(p) || p.includes(k)))) {
                    related.push(c.name);
                }
            }
            bucket.push({ name, track, why: why || "", related, isLearn: true });
        }
        bucket.sort((a, b) => (b.related.length - a.related.length) || a.name.localeCompare(b.name, "zh"));
        const shown = bucket.slice(0, maxPer);
        byTrack.set(track, shown);
        items.push(...shown);
    }
    return { items, byTrack, total: items.length, known };
}


const TRACK_PALETTE = [
    "#4a7fc1", "#3f9e8f", "#c08a2e", "#b35540", "#7a63c4", "#c25d86",
    "#6b7d8f", "#3f9a6e", "#cf6a55", "#a8813a", "#8a6bb5", "#4f9ec4",
];

function hashText(s) {
    let h = 0;
    const t = String(s == null ? "" : s);
    for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) >>> 0;
    return h;
}
function trackColor(name) {
    const n = String(name == null ? "" : name).trim();
    if (TRACK_COLORS[n]) return TRACK_COLORS[n];
    if (!n) return "#9aa0a6";
    return TRACK_PALETTE[hashText(n) % TRACK_PALETTE.length];
}
function trackKey(name) {
    return String(name == null ? "" : name)
        .toLowerCase()
        .replace(/[\s\u3000_\-·—/\\()（）【】\[\]「」]/g, "")
        .replace(/[与和及]/g, "");
}
function canonicalTrack(name) {
    const s = String(name == null ? "" : name).replace(/^[\s"'“”‘’《》【】]+|[\s"'“”‘’《》【】]+$/g, "").replace(/\s+/g, " ").trim();
    if (!s || s.length > 12 || /^(undefined|null|nan|true|false|\[object object\])$/i.test(s)) return "";
    if (TRACK_COLORS[s]) return s;
    const k = trackKey(s);
    for (const builtin of Object.keys(TRACK_COLORS)) {
        if (trackKey(builtin) === k) return builtin;
    }
    return s;
}
function trackOf(name) {
    const s = String(name || "").toLowerCase();
    for (const [track, kws] of TRACK_RULES) {
        for (const kw of kws) {
            if (/[\u4e00-\u9fff]/.test(kw)) {
                if (s.includes(kw)) return track;
            } else if (new RegExp("(^|[^a-z0-9])" + kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "([^a-z0-9]|$)", "i").test(s)) {
                return track;
            }
        }
    }
    return "其他与兴趣";
}
/* 归一键：小写后去掉空白/下划线/连字符/中点，"ip link"/"ip-link" 折叠为同一簇 */
function mergeKeyOf(t) {
    return String(t == null ? "" : t).toLowerCase().replace(/[\s\u3000_\-·]+/g, "");
}
/* 技能矩阵：标签归一 → 技能簇（篇数/均深/最近更新/方向），仅统计 status: done */
function buildSkillMatrix(tree, settings) {
    const done = [];
    const eachNote = (node, cb) => { node.notes.forEach(cb); node.folders.forEach((s) => eachNote(s, cb)); };
    eachNote(tree, (m) => {
        /* 仅统计已完成：兼容中文「完成」与英文 done；注意 "未完成"/"undone" 包含完成字样，需显式排除 */
        const s = String(m.s);
        const isDone = (s.indexOf("done") >= 0 && s.indexOf("undone") < 0) ||
                       (s.indexOf("完成") >= 0 && s.indexOf("未完成") < 0);
        if (isDone) done.push(m);
    });
    const clusters = new Map();
    const seen = new Map();
    for (const m of done) {
        for (const raw of m.t) {
            let t = String(raw).trim();
            const key = mergeKeyOf(t);
            if (!key) continue;
            if (seen.has(key)) t = seen.get(key);
            else seen.set(key, t);
            let c = clusters.get(key);
            if (!c) {
                c = { name: t, docs: [], depths: [], tokens: 0, last: "" };
                clusters.set(key, c);
            }
            c.docs.push({ p: m.p, ti: m.ti || m.n, d: m.d, v: m.v, mt: m.mt || 0, t: m.t, sm: m.sm || "" });
            c.depths.push(m.d);
            c.tokens += m.v;
            if (String(m.u) > c.last) c.last = String(m.u);
        }
    }
    const minDocs = Math.max(1, Number(settings.minDocsPerSkill) || 3);
    const list = [...clusters.values()]
        .filter((c) => c.docs.length >= minDocs)
        .map((c) => ({
            name: c.name,
            count: c.docs.length,
            avgDepth: Math.round(c.depths.reduce((a, b) => a + b, 0) / c.depths.length),
            tokens: c.tokens,
            last: c.last,
            track: (classifyCluster(c.name) || { track: "其他与兴趣", group: "其他" }).track,
            group: (classifyCluster(c.name) || { track: "其他与兴趣", group: "其他" }).group,
            docs: c.docs.slice().sort((a, b) => b.d - a.d),
        }))
        .sort((a, b) => b.count * (1 + b.avgDepth / 100) - a.count * (1 + a.avgDepth / 100));
    return { clusters: list, doneDocs: done.length };
}

function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
}
function fmtDate(u) {
    u = String(u == null ? "" : u);
    const iso = u.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return iso[1] + "-" + iso[2] + "-" + iso[3];
    if (u.length >= 8 && /^\d{8}/.test(u)) return u.slice(0, 4) + "-" + u.slice(4, 6) + "-" + u.slice(6, 8);
    return u || "—";
}
function fmtWan(n) {
    return n >= 10000 ? (n / 10000).toFixed(1) + " 万" : String(n || 0);
}
/* Token 口径（与 files-diy 的 token_count 同一倍率）：
 *   内容 Token = 每篇 md 正文去掉 frontmatter 后字符数 × 0.55（即 metadata 里的 token_count）；
 *   元数据 Token = 每篇 files/metadata.json 完整 JSON（紧凑序列化，含 created 时间等全部键）字符数 × 0.55。 */
function codePointCount(s) {
    let n = 0;
    for (const _ of String(s == null ? "" : s)) n++;
    return n;
}
function metaTokensOf(fm) {
    if (!fm || typeof fm !== "object" || !Object.keys(fm).length) return 0;
    return Math.round(codePointCount(JSON.stringify(fm)) * 0.55);
}

/* ---------------- 数据构建：扫描 frontmatter ---------------- */
function toArr(v) {
    if (Array.isArray(v)) return v.filter(Boolean).map(String);
    if (typeof v === "string" && v.trim()) return [v.trim()];
    return [];
}
// 2026-12-09 起 AI_title 从 YAML 列表改成「《A》《B》《C》」单字符串（书名号自然分隔），
// 拆出每个书名号内容；兼容迁移残留的数组写法与不带书名号的裸字符串。
function titleArr(v) {
    const out = [];
    for (const item of toArr(v)) {
        const m = [...item.matchAll(/《([^》]+)》/g)].map((x) => x[1].trim()).filter(Boolean);
        if (m.length) out.push(...m);
        else out.push(item);
    }
    return out;
}
async function loadMeta(app, file) {
    /* files-diy 4.x：14 键元数据固定存在每篇同目录的 files/metadata.json */
    const dir = file.parent ? file.parent.path : "";
    const metaPath = (dir ? dir + "/" : "") + "files/metadata.json";
    try {
        const raw = await app.vault.adapter.read(metaPath);
        const obj = JSON.parse(raw);
        return obj && typeof obj === "object" ? obj : {};
    } catch (e) {
        return {};
    }
}
async function buildData(app, settings) {
    const root = settings.rootFolder.replace(/[\\/]+$/, "");
    const rootFolder = app.vault.getAbstractFileByPath(root);
    const tree = { n: root, p: "", folders: new Map(), notes: [] };
    if (rootFolder instanceof obsidian_1.TFolder) {
        const walk = async (folder, parentNode, prefix) => {
            for (const child of folder.children) {
                if (child instanceof obsidian_1.TFolder) {
                    const key = child.name;
                    let sub = parentNode.folders.get(key);
                    if (!sub) {
                        sub = { n: child.name, p: prefix ? prefix + "/" + child.name : child.name, folders: new Map(), notes: [] };
                        parentNode.folders.set(key, sub);
                    }
                    await walk(child, sub, sub.p);
                } else if (child instanceof obsidian_1.TFile && child.extension === "md") {
                    const fm = await loadMeta(app, child);
                    const tags = toArr(fm["AI_tags"]).slice(0, 8);
                    const titles = titleArr(fm["AI_title"]);
                    parentNode.notes.push({
                        n: child.basename,
                        p: child.path,
                        v: Number(fm["token_count"]) || 0,
                        mt: metaTokensOf(fm),
                        d: Math.round(Number(fm["AI_technical_depth"]) || 0),
                        f: String(fm["AI_freshness"] || ""),
                        s: String(fm["status"] || ""),
                        vi: String(fm["visibility"] || ""),
                        u: String(fm["created"] || ""),
                        t: tags,
                        ti: titles.length ? titles[0].slice(0, 80) : "",
                        sm: String(fm["AI_summary_short"] || "").slice(0, 180),
                        ttl: titles.join(" / "),
                        smf: String(fm["AI_summary_short"] || ""),
                        sl: String(fm["AI_summary_long"] || ""),
                    });
                }
            }
        };
        await walk(rootFolder, tree, "");
    }

    /* 递归聚合：篇数 / token 总量 / 平均技术深度 */
    const agg = (node) => {
        let notes = 0, toks = 0, dsum = 0, dn = 0;
        for (const m of node.notes) {
            notes++; toks += m.v; dsum += m.d; dn++;
        }
        for (const sub of node.folders.values()) {
            const a = agg(sub);
            notes += a.n; toks += a.t; dsum += a.d * a.dn; dn += a.dn;
        }
        node._n = notes; node._t = toks;
        node._d = dn ? Math.round(dsum / dn) : 0;
        return { n: notes, t: toks, d: node._d, dn: dn };
    };
    agg(tree);

    /* 转成 ECharts 树结构 */
    const toTN = (node) => {
        const o = { name: node.n, p: root + "/" + node.p, _n: node._n, _t: node._t, _d: node._d };
        const kids = [];
        for (const sub of node.folders.values()) kids.push(toTN(sub));
        /* 叶子节点必须显式映射 name / value，ECharts 树与矩形树图依赖这两个字段 */
        for (const m of node.notes) {
            kids.push({
                name: m.n, p: m.p, value: m.v, mt: m.mt || 0, d: m.d, f: m.f, s: m.s, vi: m.vi,
                ti: m.ti, sm: m.sm, t: m.t, u: m.u,
                ttl: m.ttl || "", smf: m.smf || "", sl: m.sl || "",
            });
        }
        if (kids.length) o.children = kids;
        return o;
    };
    const full = toTN(tree);

    /* 标签索引与共现 */
    const tagNotes = {};
    const tagCount = {};
    const cooccur = new Map();
    const eachNote = (node, cb) => {
        node.notes.forEach(cb);
        node.folders.forEach((sub) => eachNote(sub, cb));
    };
    eachNote(tree, (m) => {
        const seen = [];
        for (const tg of m.t) {
            if (seen.indexOf(tg) < 0) seen.push(tg);
            if (!tagNotes[tg]) tagNotes[tg] = [];
            tagNotes[tg].push(m);
            tagCount[tg] = (tagCount[tg] || 0) + 1;
        }
        for (let i = 0; i < seen.length; i++)
            for (let j = i + 1; j < seen.length; j++) {
                const key = seen[i] < seen[j] ? seen[i] + "\u0000" + seen[j] : seen[j] + "\u0000" + seen[i];
                cooccur.set(key, (cooccur.get(key) || 0) + 1);
            }
    });
    const top = Object.keys(tagCount)
        .sort((a, b) => tagCount[b] - tagCount[a])
        .slice(0, settings.topTags);
    const tagSet = new Set(top);
    const edges = [];
    for (const [key, w] of cooccur) {
        const pair = key.split("\u0000");
        if (w >= settings.cooccurMin && tagSet.has(pair[0]) && tagSet.has(pair[1]))
            edges.push({ s: pair[0], t: pair[1], w: w });
    }
    edges.sort((a, b) => b.w - a.w);

    /* 总览统计：文章数 / 未完成 / 需复核 / 内容 Token / 元数据 Token */
    let stAll = 0, stTodo = 0, stStale = 0, stTokContent = 0, stTokMeta = 0;
    eachNote(tree, (m) => {
        stAll++; stTokContent += m.v; stTokMeta += m.mt || 0;
        const st = String(m.s || "");
        if (st.indexOf("undone") >= 0 || st.indexOf("未完成") >= 0) stTodo++;
        /* AI_freshness 现在是纯文本三档「可用 / 部分可用 / 不可用」，
         * 旧数据是「仍可用 / 部分过时 / 主体过时」，两种都认。 */
        if (/部分可用|不可用|过时/.test(m.f)) stStale++;
    });
    return {
        full: full, tagNotes: tagNotes,
        graph: { tags: top.map((t) => ({ t: t, c: tagCount[t] })), e: edges },
        stats: { all: stAll, todo: stTodo, stale: stStale, tokContent: stTokContent, tokMeta: stTokMeta },
        rootLabel: root,
        skill: buildSkillMatrix(tree, settings),
    };
}

/* ---------------- 矩形树图：纯 DOM 自绘（平铺层级，全文字，不重排） ----------------
 * 层级：技能树 → 方向（大块 + 左上角标） → 小组长（分区 + 角标） → 技能簇（小色块，全名显示）
 * 所有层级同时铺在一张画布上，点击只切详情栏、不跳页、不重置布局；颜色按方向固定，
 * 同方向的小块共用同一套「方向色 + 小组角标」。
 */
function isWideChar(ch) { return /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch); }
function labelUnits(s) {
    let u = 0;
    for (const ch of String(s || "")) u += isWideChar(ch) ? 1 : 0.56;
    return u;
}
function hexToRgb(hex) {
    const h = String(hex || "").replace("#", "").trim();
    const s = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
    const n = parseInt(s, 16);
    if (!s || isNaN(n) || s.length < 6) return { r: 128, g: 128, b: 128 };
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}
function rgbaOf(hex, a) {
    const c = hexToRgb(hex);
    return "rgba(" + c.r + "," + c.g + "," + c.b + "," + a + ")";
}
function readableOn(hex) {
    const c = hexToRgb(hex);
    const lum = (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255;
    return lum > 0.62 ? "#111827" : "#ffffff";
}
/* 名称切分为可换行的词块：中文逐字可断，英文在空格/连字符/斜杠/点等处分块（分隔符留在前一块尾部） */
function labelTokens(s) {
    const out = [];
    let cur = "";
    for (const ch of String(s || "")) {
        if (isWideChar(ch)) {
            if (cur) { out.push(cur); cur = ""; }
            out.push(ch);
        } else if (" -/_.,+&:()[]".indexOf(ch) >= 0) {
            cur += ch;
            out.push(cur);
            cur = "";
        } else cur += ch;
    }
    if (cur) out.push(cur);
    return out;
}
function labelCharW(ch, f) { return isWideChar(ch) ? f : f * 0.58; }
function tokenWidth(t, f) {
    let w = 0;
    for (const ch of t) w += labelCharW(ch, f);
    return w;
}
/* 折行排布：返回 { font, lines } 或 null（放不下）。
 * 中文逐字可断；英文按词块（以空格/连字符/斜杠/点等分隔）折行，单个词块比整行宽才逐字断。
 * 渲染时直接用 lines 写 <span>，与测量完全一致，不依赖浏览器断行。 */
function wrapLabel(name, w, h, maxFont, minFont) {
    const s = String(name == null ? "" : name);
    if (!s) return { font: 9, lines: [""] };
    const toks = labelTokens(s);
    const lo = minFont || 8;
    for (let f = maxFont || 12.5; f >= lo; f -= 0.5) {
        const tw = w - 8, th = h - 6;
        if (tw < f || th < f) continue;
        const lh = f * 1.24;
        const maxLines = Math.floor((th + 0.01) / lh);
        if (maxLines < 1) continue;
        const lines = [""];
        let cur = 0, ok = true;
        for (const tk of toks) {
            const cw = tokenWidth(tk, f);
            if (cw > tw + 0.01) {
                for (const ch of tk) {
                    const c = labelCharW(ch, f);
                    if (c > tw + 0.01) { ok = false; break; }
                    if (cur > 0 && cur + c > tw + 0.01) { lines.push(ch); cur = c; }
                    else { lines[lines.length - 1] += ch; cur += c; }
                    if (lines.length > maxLines) { ok = false; break; }
                }
                if (!ok) break;
            } else if (cur > 0 && cur + cw > tw + 0.01) {
                lines.push(tk); cur = cw;
                if (lines.length > maxLines) { ok = false; break; }
            } else {
                lines[lines.length - 1] += tk; cur += cw;
            }
        }
        if (ok && lines.length <= maxLines) return { font: f, lines };
    }
    return null;
}
function fitLabelFont(name, w, h) {
    const r = wrapLabel(name, w, h);
    return r ? r.font : 0;
}
/* 每个技能簇的「理想宽度」：一行按 10.5px 字号完整放下名称 + 篇数加成（篇数越多块越宽） */
const ROW_H0 = 22.5;          /* 基准行高：一行 10.5px 字 + 上下留白 */
function cellIdealWidth(c) {
    const L = labelUnits(c.name);
    const bonus = c.kind === "learn" ? 8 : Math.min(84, 13 * Math.sqrt(c.count || 0));
    return Math.ceil(L * 11.5 + 12 + bonus);
}
/* 角标所需宽度（与 styles.css 字号对应） */
function trackBadgeWidth(name) { return labelUnits(name) * 13.6 + 112; }
function groupBadgeWidth(name) { return labelUnits(name) * 11 + 42; }
/* Squarified treemap：就地给 items 写入 r = {x,y,w,h} */
function squarify(items, x, y, w, h) {
    if (!items || !items.length || w <= 0.01 || h <= 0.01) return;
    let total = 0;
    for (const it of items) total += it.weight > 0 ? it.weight : 0.0001;
    const scale = (w * h) / total;
    const list = items.map((it) => ({ it, area: Math.max(1e-6, (it.weight > 0 ? it.weight : 0.0001) * scale) }));
    list.sort((a, b) => b.area - a.area);
    const worst = (row, t) => {
        let mx = 0, mn = Infinity;
        for (const e of row) { if (e.area > mx) mx = e.area; if (e.area < mn) mn = e.area; }
        const t2 = t * t;
        return Math.max(t2 / mn, mx / t2);
    };
    let X = x, Y = y, W = w, H = h, i = 0;
    const n = list.length;
    while (i < n) {
        if (W <= 0.01 || H <= 0.01) { for (; i < n; i++) list[i].it.r = { x: X, y: Y, w: 0, h: 0 }; break; }
        const side = Math.min(W, H);
        const row = [];
        let rowArea = 0, best = Infinity;
        while (i < n) {
            const cand = list[i];
            const na = rowArea + cand.area;
            const t = na / side;
            const wr = worst(row.concat(cand), t);
            if (!row.length || wr <= best + 1e-9) { row.push(cand); rowArea = na; best = wr; i++; }
            else break;
        }
        const t = rowArea / side;
        if (W >= H) {
            let yy = Y;
            for (let k = 0; k < row.length; k++) {
                const hh = k === row.length - 1 ? (Y + H - yy) : row[k].area / t;
                row[k].it.r = { x: X, y: yy, w: t, h: hh };
                yy += hh;
            }
            X += t; W -= t;
        } else {
            let xx = X;
            for (let k = 0; k < row.length; k++) {
                const ww = k === row.length - 1 ? (X + W - xx) : row[k].area / t;
                row[k].it.r = { x: xx, y: Y, w: ww, h: t };
                xx += ww;
            }
            Y += t; H -= t;
        }
    }
}
/* 小组内排布：按「理想宽度」贪心折行，行高 = 小组内高 / 行数，行内块宽拉伸填满整行。
 * 每个块的宽度都不小于它完整放下名称所需的宽度、行高不小于一行字高 —— 文字必然完整可见。
 * 返回需要放大的倍数（1 表示刚好放下；>1 表示当前小组矩形太窄/太矮，调用方按倍数加权重排）。 */
function packGroupCells(g, inner) {
    const W = inner.w, H = inner.h;
    const cells = g.cells;
    if (!cells.length) return 1;
    if (W < 20 || H < 12) return 1.6;
    const ordered = cells.slice().sort((a, b) => (b._iw - a._iw) || ((b.count || 0) - (a.count || 0)) || (a.name < b.name ? -1 : 1));
    const rows = [];
    let row = [], rw = 0;
    for (const c of ordered) {
        if (rw > 0 && rw + c._iw > W) { rows.push({ items: row, w: rw }); row = []; rw = 0; }
        row.push(c); rw += c._iw;
    }
    if (row.length) rows.push({ items: row, w: rw });
    const R = rows.length;
    const rowH = H / R;
    if (rowH < 17) return Math.min(2, (17.5 * R) / Math.max(1, H));
    let y = inner.y, need = 1;
    for (let i = 0; i < R; i++) {
        const r = rows[i];
        const h = i === R - 1 ? (inner.y + H - y) : rowH;
        const extra = Math.max(0, W - r.w);
        let x = inner.x;
        for (let k = 0; k < r.items.length; k++) {
            const c = r.items[k];
            const w = k === r.items.length - 1 ? (inner.x + W - x) : (c._iw + extra * (c._iw / r.w));
            c.r = { x: x, y: y, w: w, h: h };
            if (!wrapLabel(c.name, w, h)) need = Math.max(need, 1.25);
            x += w;
        }
        y += h;
    }
    return need;
}
/* 自顶向下布局：方向块 → 小组块（squarify）→ 小组内折行排布；
 * 极少数太窄/太矮的小组只给自己加权重新布局（父级权重是子级之和），直到每个块都能完整显示名称。 */
const PAD_TK = 28, PAD_GX = 4, PAD_GB = 4, PAD_G = 21, PAD_GX2 = 2, PAD_GB2 = 2;
function layoutSkillView(view, width) {
    const W = Math.max(760, Math.round(width || 1000));
    const tracks = view.tracks;
    if (!tracks.length) return { width: W, height: 460 };
    for (const t of tracks) {
        t._mul = 1;
        t._pad = trackBadgeWidth(t.name) * 24 + 36;
        for (const g of t.groups) {
            g._mul = 1;
            g._pad = groupBadgeWidth(g.name) * 22 + 20;
            for (const c of g.cells) c._iw = cellIdealWidth(c);
        }
    }
    let H = 520, lastBad = 0;
    for (let round = 0; round < 40; round++) {
        let total = 0;
        for (const t of tracks) {
            let tw = 0;
            for (const g of t.groups) {
                let area = 0;
                for (const c of g.cells) area += c._iw * ROW_H0;
                /* 1.05 倍余量给折行时每行行尾的空隙；角标带与内边距的占位记在 _pad 里逐轮校准 */
                g.weight = area * 1.12 * g._mul + g._pad;
                tw += g.weight;
            }
            t.weight = tw * t._mul + t._pad;
            total += t.weight;
        }
        H = Math.max(520, Math.round(total / W));
        squarify(tracks, 0, 0, W, H);
        let bad = 0;
        for (const t of tracks) {
            if (!t.r) { bad++; continue; }
            /* 方向块的真实占位 = 顶部角标带 + 四周边距，随实际宽高校准（只增不减） */
            const tNeed = PAD_TK * t.r.w + PAD_GX * 2 * t.r.h + PAD_GB * t.r.w + 12;
            if (tNeed > t._pad + 1) { t._pad = tNeed; bad++; }
            const cx = t.r.x + PAD_GX, cy = t.r.y + PAD_TK;
            const cw = Math.max(1, t.r.w - PAD_GX * 2), ch = Math.max(1, t.r.h - PAD_TK - PAD_GB);
            t._inner = { x: cx, y: cy, w: cw, h: ch };
            squarify(t.groups, cx, cy, cw, ch);
            for (const g of t.groups) {
                if (!g.r) { bad++; continue; }
                g._inner = { x: g.r.x + PAD_GX2, y: g.r.y + PAD_G, w: Math.max(1, g.r.w - PAD_GX2 * 2), h: Math.max(1, g.r.h - PAD_G - PAD_GB2) };
                const gNeed = PAD_G * g.r.w + PAD_GX2 * 2 * g.r.h + PAD_GB2 * g.r.w + 8;
                if (gNeed > g._pad + 1) { g._pad = gNeed; bad++; }
                /* 不管尺寸是否达标都排一遍：保证每个块都有位置，绝不丢块。
                 * 角标太挤不靠放大分区解决，而是由渲染时按分区宽度自适应缩小角标字号。 */
                const needMul = packGroupCells(g, g._inner);
                if (needMul > 1.001 && g._mul < 5) { g._mul *= Math.min(needMul, 1.8); bad++; }
            }
        }
        lastBad = bad;
        if (!bad) break;
    }
    view._bad = lastBad;
    return { width: W, height: H };
}

/* 把布局好的视图渲染成绝对定位的 HTML（一次性 innerHTML，无动画、无下钻、不重排） */
function renderSkillHtml(view, TH) {
    let h = "";
    const px = (v) => Math.round(v * 10) / 10;
    const layer = (z, body) => '<div style="position:absolute;inset:0;z-index:' + z + ';pointer-events:none">' + body + "</div>";
    let z0 = "", z1 = "", z2 = "", z3 = "", z4 = "";
    for (const t of view.tracks) {
        if (!t.r || t.r.w <= 0 || t.r.h <= 0) continue;
        const col = t.color;
        z0 += '<div class="xy-nav-tk" style="left:' + px(t.r.x) + "px;top:" + px(t.r.y) + "px;width:" + px(t.r.w) + "px;height:" + px(t.r.h) +
            "px;background:" + rgbaOf(col, 0.07) + ";border-color:" + rgbaOf(col, 0.45) + '"></div>';
        const tNeed = trackBadgeWidth(t.name), tFs = Math.max(8, Math.min(13.5, 13.5 * (t.r.w - 12) / tNeed));
        z3 += '<div class="xy-nav-tk-badge" data-kind="track" data-track="' + esc(t.name) + '" style="left:' + px(t.r.x + 4) + "px;top:" + px(t.r.y + 3) +
            "px;background:" + col + ";color:" + readableOn(col) + ";font-size:" + Math.round(tFs * 10) / 10 + "px" + '">' + esc(t.name) +
            '<span class="xy-nav-badge-sub" style="font-size:' + Math.round(tFs * 7.8) / 10 + 'px">' + t.clusterCount + " 簇 · " + t.count + " 篇</span></div>";
        for (const g of t.groups) {
            if (!g.r || g.r.w <= 0 || g.r.h <= 0) continue;
            const gcol = g.isLearn ? TH.mutedFg : col;
            z1 += '<div class="xy-nav-grp" style="left:' + px(g.r.x) + "px;top:" + px(g.r.y) + "px;width:" + px(g.r.w) + "px;height:" + px(g.r.h) +
                "px;border-color:" + rgbaOf(gcol, g.isLearn ? 0.5 : 0.42) + ";background:" + rgbaOf(gcol, g.isLearn ? 0.04 : 0.05) +
                ";border-style:" + (g.isLearn ? "dashed" : "solid") + '"></div>';
            const gFs = Math.max(7.5, Math.min(11, 11 * (g.r.w - 10) / groupBadgeWidth(g.name)));
            z4 += '<div class="xy-nav-grp-badge" data-kind="group" data-track="' + esc(t.name) + '" data-group="' + esc(g.name) + '" style="left:' +
                px(g.r.x + 4) + "px;top:" + px(g.r.y + 2) + "px;color:" + (g.isLearn ? TH.mutedFg : TH.fg) + ";border-color:" + rgbaOf(gcol, 0.6) +
                ";background:" + TH.card + ";font-size:" + Math.round(gFs * 10) / 10 + 'px">' + esc(g.name) +
                '<span class="xy-nav-badge-sub" style="font-size:' + Math.round(gFs * 8.6) / 10 + 'px">' + g.clusterCount + "</span></div>";
            for (const c of g.cells) {
                if (!c.r || c.r.w <= 0 || c.r.h <= 0) continue;
                const isLearn = c.kind === "learn";
                const maxF = Math.min(17, Math.max(12.5, Math.min(c.r.w, c.r.h) * 0.42));
                const lab = wrapLabel(c.name, c.r.w, c.r.h, maxF) || wrapLabel(c.name, c.r.w, c.r.h) || wrapLabel(c.name, c.r.w, c.r.h, 8, 5) || { font: 5, lines: [String(c.name || "")] };
                const fs = lab.font;
                const bg = isLearn ? rgbaOf(col, 0.13) : rgbaOf(col, 0.82);
                const fg = isLearn ? TH.fg : readableOn(col);
                const title = isLearn
                    ? "建议学习：" + c.name + " · " + t.name
                    : (c.name + " · " + c.count + " 篇 · 均深 " + c.avgDepth + " · 方向：" + t.name + " · 小组：" + g.name);
                z2 += '<div class="xy-nav-cl' + (isLearn ? " xy-nav-cl-learn" : "") + '" data-kind="' + (isLearn ? "learn" : "cluster") +
                    '" data-track="' + esc(t.name) + '" data-cname="' + esc(c.name) + '" data-group="' + esc(g.name) +
                    '" title="' + esc(title) + '" style="left:' + px(c.r.x) + "px;top:" + px(c.r.y) + "px;width:" + px(c.r.w) + "px;height:" + px(c.r.h) +
                    "px;background:" + bg + ";color:" + fg + ";font-size:" + fs + "px;line-height:" + Math.round(fs * 1.24 * 10) / 10 + "px" +
                    (isLearn ? ";border-color:" + rgbaOf(col, 0.75) : "") + '">' +
                    lab.lines.map((ln) => '<span class="xy-nav-cl-line">' + esc(ln) + "</span>").join("") + "</div>";
            }
        }
    }
    return layer(0, z0) + layer(1, z1) + layer(2, z2) + layer(3, z3) + layer(4, z4);
}

/* ---------------- 主视图 ---------------- */
const RESCAN_TIP =
    "什么时候需要重新扫描\n" +
    "· 打开本面板时会自动扫一次；之后只有点「重新扫描」/ 关掉面板重开 / 重启 Obsidian 才会更新\n" +
    "· 写了新笔记、改了 AI_tags、或 files/metadata.json 变了之后，点一下即可\n" +
    "\n" +
    "会不会卡\n" +
    "· 只读白名单下每篇的 files/metadata.json（不读正文、不联网、不调模型）\n" +
    "· 全量约 0.3 秒；点击后按钮显示「扫描中…」，界面短暂停顿后整图刷新，不会卡死";

class NavView extends obsidian_1.ItemView {
    constructor(leaf, plugin) {
        super(leaf);
        this.plugin = plugin;
        this.data = null;
        this.curView = "skill";
        this.q = "";
        this._sel = null;
        this._view = null;
        this.CAPTIONS = {
            skill: "颜色 = 方向 · 角标 = 小组长 · 块宽随篇数加宽 · 实色块 = 已掌握 · 虚线块 = 建议学习 · 点击任意块看详情（不跳页）",
        };
    }
    getViewType() { return VIEW_TYPE; }
    getDisplayText() { return "知识库导航图"; }
    getIcon() { return "git-fork"; }

    async onOpen() {
        const el = this.contentEl;
        el.empty();
        el.addClass("xy-nav-root");

        /* 工具行：统计 + 搜索 + 刷新 */
        const bar = el.createDiv({ cls: "xy-nav-bar" });
        this.chipsEl = bar.createDiv({ cls: "xy-nav-chips" });
        const right = bar.createDiv({ cls: "xy-nav-bar-right" });
        this.qEl = right.createEl("input", {
            cls: "xy-nav-search", type: "search",
            attr: { placeholder: "搜索 名称 / AI标题 / 标签", "aria-label": "搜索笔记" },
        });

        /* 说明 + 工具行：学习开关 / 两个导出 / 重新扫描（搜索框单独留在上面一行，避免误认） */
        const tabs = el.createDiv({ cls: "xy-nav-tabs" });
        this.tabBtns = {};
        this.captionEl = tabs.createDiv({ cls: "xy-nav-caption" });
        const tools = tabs.createDiv({ cls: "xy-nav-tools" });
        this.learnBtn = tools.createEl("button", { cls: "xy-nav-tab xy-nav-tool-btn" });
        this.syncLearnBtn();
        this.learnBtn.addEventListener("click", async () => {
            this.plugin.settings.showLearning = !this.plugin.settings.showLearning;
            await this.plugin.saveSettings();
            this.syncLearnBtn();
            this.render();
        });
        tools.createEl("button", { cls: "xy-nav-tab xy-nav-tool-btn", text: "导出技能清单" })
            .addEventListener("click", () => this.exportList("skill"));
        tools.createEl("button", { cls: "xy-nav-tab xy-nav-tool-btn", text: "导出学习清单" })
            .addEventListener("click", () => this.exportList("learn"));
        /* 导出文章精简内容：点开勾选要带上的字段（默认三项全选） */
        const condWrap = tools.createDiv({ cls: "xy-nav-export-wrap" });
        const condBtn = condWrap.createEl("button", { cls: "xy-nav-tab xy-nav-tool-btn", text: "导出文章精简内容" });
        const condPop = condWrap.createDiv({ cls: "xy-nav-pop" });
        condPop.createDiv({ cls: "xy-nav-pop-title", text: "勾选要导出的内容：" });
        this.exportOpts = { title: true, short: true, long: true };
        const optDefs = [["title", "AI 标题"], ["short", "短摘要"], ["long", "长摘要"]];
        for (const [k, label] of optDefs) {
            const lab = condPop.createEl("label", { cls: "xy-nav-pop-item" });
            const cb = lab.createEl("input", { type: "checkbox" });
            cb.checked = true;
            cb.addEventListener("change", () => { this.exportOpts[k] = cb.checked; });
            lab.createEl("span", { text: label });
        }
        const condGo = condPop.createEl("button", { cls: "xy-nav-btn xy-nav-pop-go", text: "导出" });
        condBtn.addEventListener("click", () => condPop.classList.toggle("is-open"));
        if (typeof document !== "undefined" && this.registerDomEvent) {
            this.registerDomEvent(document, "click", (ev) => {
                if (!condWrap.contains(ev.target)) condPop.classList.remove("is-open");
            });
        }
        condGo.addEventListener("click", () => {
            condPop.classList.remove("is-open");
            const o = this.exportOpts || {};
            if (!o.title && !o.short && !o.long) { new obsidian_1.Notice("至少勾选一项再导出"); return; }
            this.exportCondensed(o);
        });
        tools.createDiv({ cls: "xy-nav-tools-sep" });
        this.refreshBtn = tools.createEl("button", { cls: "xy-nav-tab xy-nav-tool-btn", text: "重新扫描" });
        const rHint = tools.createEl("span", { cls: "xy-nav-info", text: "?" });
        rHint.setAttribute("data-tip", RESCAN_TIP);

        /* 图表（左）+ 常驻详情栏（右） */
        const body = el.createDiv({ cls: "xy-nav-body" });
        const mainCol = body.createDiv({ cls: "xy-nav-main" });
        this.chartEl = mainCol.createDiv({ cls: "xy-nav-chart" });
        this.chartEl.setAttribute("role", "img");
        this.chartEl.setAttribute("aria-label", "知识库技能与学习树");
        this.canvasEl = this.chartEl.createDiv({ cls: "xy-nav-canvas" });
        this.detailEl = body.createDiv({ cls: "xy-nav-detail" });

        this.qEl.addEventListener("input", () => {
            clearTimeout(this._qTimer);
            this._qTimer = setTimeout(() => { this.q = this.qEl.value.trim().toLowerCase(); this.render(); }, 180);
        });
        this.refreshBtn.addEventListener("click", async () => {
            this.refreshBtn.disabled = true;
            this.refreshBtn.setText("扫描中…");
            await this.rescan();
            this.refreshBtn.disabled = false;
            this.refreshBtn.setText("重新扫描");
            this.render();
        });
        /* 图内点击：只切换详情栏 + 高亮，不跳页、不重排、不缩放 */
        this.chartEl.addEventListener("click", (ev) => {
            const el2 = ev.target.closest ? ev.target.closest("[data-kind]") : null;
            if (el2) this.onPick(el2);
        });
        /* 详情栏：打开笔记 / 复制路径 / 点小组→簇 */
        this.detailEl.addEventListener("click", (ev) => {
            const t = ev.target;
            const open = t.closest("[data-open]");
            if (open) {
                const f = this.app.vault.getAbstractFileByPath(open.getAttribute("data-open"));
                if (f instanceof obsidian_1.TFile) this.app.workspace.getLeaf("tab").openFile(f);
                return;
            }
            const cp = t.closest("[data-copy]");
            if (cp) {
                const txt = cp.getAttribute("data-copy");
                const done = () => { const o = cp.textContent; cp.textContent = "已复制"; setTimeout(() => { cp.textContent = o; }, 1400); };
                this.copyText(txt, done);
                return;
            }
            const pickC = t.closest("[data-pick-cluster]");
            if (pickC) {
                const c = this.data.skill.clusters.find((x) => x.name === pickC.getAttribute("data-pick-cluster"));
                if (c) { this._sel = { kind: "cluster", track: c.track, name: c.name }; this.applySelection(); this.detailEl.innerHTML = this.clusterHtml(c); }
                return;
            }
            const pickG = t.closest("[data-pick-group]");
            if (pickG) {
                const tn = pickG.getAttribute("data-track"), gn = pickG.getAttribute("data-pick-group");
                const tr = this._view && this._view.tracks.find((x) => x.name === tn);
                const gr = tr && tr.groups.find((x) => x.name === gn);
                if (gr) { this._sel = { kind: "group", track: tn, name: gn }; this.applySelection(); this.detailEl.innerHTML = this.groupHtml(tr, gr); }
                return;
            }
            const pickT = t.closest("[data-pick-track]");
            if (pickT) {
                const tn = pickT.getAttribute("data-pick-track");
                const tr = this._view && this._view.tracks.find((x) => x.name === tn);
                if (tr) { this._sel = { kind: "track", track: tn, name: tn }; this.applySelection(); this.detailEl.innerHTML = this.trackHtml(tr); }
            }
        });

        /* 主题变化时重绘 */
        this.registerEvent(this.app.workspace.on("css-change", () => { this.resolveTheme(); this.render(); }));

        await this.rescan();
        this.resolveTheme();
        this._ro = new ResizeObserver(() => {
            clearTimeout(this._roTimer);
            this._roTimer = setTimeout(() => {
                const w = this.chartEl ? this.chartEl.clientWidth - 2 : 0;
                if (w > 0 && Math.abs(w - (this._lastWidth || 0)) > 10) this.render();
            }, 160);
        });
        this._ro.observe(this.chartEl);
        try {
            this.syncTabs();
            this.render();
            this.detailEl.innerHTML = this.overviewHtml();
        } catch (e) {
            this.chartEl.setText("首屏渲染失败：" + (e && e.message ? e.message : e));
        }
    }

    copyText(txt, ok) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(txt).then(ok, () => this.copyTextFallback(txt, ok));
        } else this.copyTextFallback(txt, ok);
    }
    copyTextFallback(txt, ok) {
        try {
            const ta = document.createElement("textarea");
            ta.value = txt;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            document.body.removeChild(ta);
            ok();
        } catch (e) { /* 复制失败时静默 */ }
    }

    async onClose() {
        if (this._ro) this._ro.disconnect();
        clearTimeout(this._roTimer);
    }

    async rescan() {
        this.data = await buildData(this.app, this.plugin.settings);
        this.data.learn = buildLearnSuggestions(this.data.skill.clusters, this.plugin.settings);
        this.renderChips();
        this._sel = null;
    }

    /* 顶部统计条：内容 / 元数据两个 Token 数字（不再用旧的「总 Token ?」角标） */
    renderChips() {
        if (!this.chipsEl || !this.data) return;
        const s = this.data.stats;
        this.chipsEl.innerHTML =
            '<span class="xy-nav-chip">' + esc(this.data.rootLabel) + '</span>' +
            '<span class="xy-nav-chip" title="白名单目录下所有 .md 笔记（含未完成）">文章 ' + s.all + '</span>' +
            '<span class="xy-nav-chip" title="所有 md 正文的 token：每篇按 files-diy 口径（去掉 frontmatter 后字符数 × 0.55）估算，即各篇 token_count 之和">内容 Token ' + fmtWan(s.tokContent) + '</span>' +
            '<span class="xy-nav-chip" title="所有元数据的 token：每篇 files/metadata.json 完整 14 键 JSON（含 created 时间等）字符数 × 0.55 后求和">元数据 Token ' + fmtWan(s.tokMeta) + '</span>' +
            '<span class="xy-nav-chip" title="metadata.json 的 status 为「未完成 / undone」的文章数">未完成 ' + s.todo + '</span>' +
            '<span class="xy-nav-chip" title="metadata.json 的 AI_freshness 为「部分可用 / 不可用（过时）」的文章数">需复核 ' + s.stale + '</span>' +
            '<span class="xy-nav-chip" title="status 完成的文章里，按 AI_tags 归并出的技能簇数">技能簇 ' + this.data.skill.clusters.length + '</span>' +
            '<span class="xy-nav-chip" title="按学习树缺口推算的建议学习技能数（可开关）">建议学习 ' + this.data.learn.total + '</span>';
    }

    syncTabs() {
        for (const id of Object.keys(this.tabBtns)) {
            this.tabBtns[id].toggleClass("is-active", id === this.curView);
        }
        this.captionEl.setText(this.CAPTIONS[this.curView]);
    }
    syncLearnBtn() {
        const on = !!this.plugin.settings.showLearning;
        this.learnBtn.setText(on ? "学习建议：开" : "学习建议：关");
        this.learnBtn.toggleClass("is-active", on);
    }

    resolveTheme() {
        const cs = getComputedStyle(document.body);
        const v = (n) => cs.getPropertyValue(n).trim();
        this.TH = {
            fg: v("--text-normal") || "#333", mutedFg: v("--text-muted") || "#888",
            border: v("--background-modifier-border") || "#ddd", card: v("--background-primary") || "#fff",
            pop: v("--background-secondary") || "#f5f5f5", s1: v("--interactive-accent") || "#4a7fc1",
        };
    }

    /* ---------- 视图模型：技能簇 → 方向 → 小组 → 簇（+ 建议学习） ---------- */
    noteMatch(m, q) {
        if (!q) return true;
        const nm = String(m.name == null ? "" : m.name).toLowerCase();
        if (nm.indexOf(q) >= 0) return true;
        if (m.ti && m.ti.toLowerCase().indexOf(q) >= 0) return true;
        for (const tg of (m.t || [])) if (tg.toLowerCase().indexOf(q) >= 0) return true;
        return false;
    }
    buildSkillView(q) {
        const settings = this.plugin.settings;
        let clusters = this.data.skill.clusters;
        if (q) {
            clusters = clusters.filter((c) =>
                mergeKeyOf(c.name).indexOf(mergeKeyOf(q)) >= 0 ||
                c.docs.some((d) => this.noteMatch({ name: d.ti, ti: d.ti, t: d.t }, q)));
        }
        const tracks = buildTaxonomyTree(clusters, settings);
        const learn = this.data.learn || { byTrack: new Map() };
        const showLearn = !!settings.showLearning;
        const view = { tracks: [] };
        for (const t of tracks) {
            const tn = {
                kind: "track", name: t.name, color: trackColor(t.name), count: t.count,
                clusterCount: t.clusterCount, groups: [],
            };
            for (const g of t.groups) {
                const gn = { kind: "group", name: g.name, count: g.count, clusterCount: g.clusters.length, isLearn: false, cells: [] };
                for (const c of g.clusters) {
                    gn.cells.push({
                        kind: "cluster", name: c.name, count: c.count, avgDepth: c.avgDepth,
                        docs: c.docs, ref: c,
                    });
                }
                tn.groups.push(gn);
            }
            if (showLearn) {
                let sugg = learn.byTrack.get(t.name) || [];
                if (q) sugg = sugg.filter((x) => mergeKeyOf(x.name).indexOf(mergeKeyOf(q)) >= 0 || String(x.why || "").toLowerCase().indexOf(q) >= 0);
                if (sugg.length) {
                    tn.groups.push({
                        kind: "group", name: "建议学习", count: 0, clusterCount: sugg.length, isLearn: true,
                        cells: sugg.map((x) => ({ kind: "learn", name: x.name, count: 0, ref: x })),
                    });
                }
            }
            if (tn.groups.length) view.tracks.push(tn);
        }
        return view;
    }

    /* ---------- 渲染（一次性铺平所有层级；只重绘 DOM，不做缩放/下钻重排） ---------- */
    render() {
        if (!this.canvasEl || !this.data || this.curView !== "skill") return;
        const view = this.buildSkillView(this.q);
        this._view = view;
        const cw = this.chartEl && this.chartEl.clientWidth ? this.chartEl.clientWidth - 2 : 0;
        const width = cw > 200 ? cw : 1100;
        this._lastWidth = width;
        if (!view.tracks.length) {
            this.canvasEl.style.width = "auto";
            this.canvasEl.style.height = "auto";
            this.canvasEl.innerHTML = '<div class="xy-nav-empty">' + (this.q ? "没有匹配「" + esc(this.q) + "」的块，换个关键词试试" : "没有可展示的块") + "</div>";
            return;
        }
        const size = layoutSkillView(view, width);
        this.canvasEl.style.width = size.width + "px";
        this.canvasEl.style.height = size.height + "px";
        this.canvasEl.innerHTML = renderSkillHtml(view, this.TH);
        this.applySelection();
        this.captionEl.setText(this.CAPTIONS[this.curView]);
    }

    applySelection() {
        if (!this.canvasEl) return;
        const olds = this.canvasEl.querySelectorAll(".xy-nav-cl.is-sel, .xy-nav-tk-badge.is-sel, .xy-nav-grp-badge.is-sel");
        olds.forEach((x) => x.removeClass("is-sel"));
        if (!this._sel) return;
        const sel = this._sel;
        const nodes = this.canvasEl.querySelectorAll('[data-kind="' + sel.kind + '"]');
        for (const n of nodes) {
            if (sel.kind === "track" && n.getAttribute("data-track") === sel.name) { n.addClass("is-sel"); break; }
            if (sel.kind === "group" && n.getAttribute("data-track") === sel.track && n.getAttribute("data-group") === sel.name && n.classList.contains("xy-nav-grp-badge")) { n.addClass("is-sel"); break; }
            if ((sel.kind === "cluster" || sel.kind === "learn") && n.getAttribute("data-cname") === sel.name && n.getAttribute("data-track") === sel.track) { n.addClass("is-sel"); break; }
        }
    }

    onPick(el) {
        const kind = el.getAttribute("data-kind");
        const track = el.getAttribute("data-track") || "";
        const cname = el.getAttribute("data-cname") || "";
        const gname = el.getAttribute("data-group") || "";
        const view = this._view || this.buildSkillView(this.q);
        const tNode = view.tracks.find((x) => x.name === track);
        if (kind === "cluster") {
            const c = this.data.skill.clusters.find((x) => x.name === cname);
            if (!c) return;
            this._sel = { kind: "cluster", track: track, name: cname };
            this.detailEl.innerHTML = this.clusterHtml(c);
        } else if (kind === "learn") {
            const x = (this.data.learn.items || []).find((i) => i.name === cname && i.track === track);
            if (!x) return;
            this._sel = { kind: "learn", track: track, name: cname };
            this.detailEl.innerHTML = this.learnHtml({ name: x.name, track: x.track, why: x.why, related: x.related });
        } else if (kind === "group") {
            const gNode = tNode && tNode.groups.find((x) => x.name === gname);
            if (!gNode) return;
            this._sel = { kind: "group", track: track, name: gname };
            this.detailEl.innerHTML = this.groupHtml(tNode, gNode);
        } else if (kind === "track") {
            if (!tNode) return;
            this._sel = { kind: "track", track: track, name: track };
            this.detailEl.innerHTML = this.trackHtml(tNode);
        }
        this.applySelection();
    }

    /* ---------- 详情面板 ---------- */
    overviewHtml() {
        const sk = this.data.skill;
        const view = this._view;
        let h = '<div class="xy-nav-detail-title">技能树总览</div>';
        h += '<div class="xy-nav-detail-row">' +
            '<span class="xy-nav-badge">' + sk.doneDocs + " 篇 done</span>" +
            '<span class="xy-nav-badge">' + sk.clusters.length + " 个技能簇</span>" +
            '<span class="xy-nav-badge">' + (view ? view.tracks.length : 0) + " 个方向</span></div>";
        h += '<div class="xy-nav-detail-sm">平铺展示：方向大写块 → 小组角标分区 → 技能簇小色块，全部同时可见；点击任意方块只在这里看详情与代表笔记，不跳页、不重排。虚线浅块是建议学习的新枝节，每次重新扫描自动更新。</div>';
        if (view) {
            h += '<div class="xy-nav-detail-path" style="margin-top:8px;">方向一览（点击定位详情）：</div>';
            for (const t of view.tracks) {
                h += '<div class="xy-nav-noterow"><span class="xy-nav-dot" style="background:' + t.color + '"></span>' +
                    '<a class="xy-nav-link" role="button" data-pick-track="' + esc(t.name) + '">' + esc(t.name) + "</a>" +
                    '<span class="xy-nav-notehint">' + t.clusterCount + " 簇 · " + t.count + " 篇 · " + t.groups.length + " 组</span></div>";
            }
        }
        return h;
    }
    noteHtml(d) {
        let h = '<div class="xy-nav-detail-head">';
        h += '<div class="xy-nav-detail-main">';
        h += '<div class="xy-nav-detail-title">' + esc(d.ti || d.name) + "</div>";
        h += '<div class="xy-nav-detail-path"><code>' + esc(d.p) + "</code></div>";
        h += '<div class="xy-nav-detail-row">' + this.badges(d) +
            '<span class="xy-nav-badge">深度 ' + (d.d == null ? "—" : d.d) + "</span>" +
            '<span class="xy-nav-badge">内容 ' + (d.v || 0) + "</span>" +
            '<span class="xy-nav-badge">元数据 ' + (d.mt || 0) + "</span>" +
            '<span class="xy-nav-badge">创建 ' + fmtDate(d.u) + "</span></div>";
        if (d.t && d.t.length)
            h += '<div class="xy-nav-detail-row">' + d.t.map((t) => '<span class="xy-nav-badge">' + esc(t) + "</span>").join("") + "</div>";
        if (d.sm) h += '<div class="xy-nav-detail-sm">' + esc(d.sm) + "</div>";
        h += "</div>";
        h += '<div class="xy-nav-detail-actions">' +
            '<button type="button" class="xy-nav-btn" data-open="' + esc(d.p) + '">打开笔记</button>' +
            '<button type="button" class="xy-nav-btn xy-nav-btn-ghost" data-copy="' + esc(d.p) + '">复制路径</button>' +
            "</div></div>";
        return h;
    }
    badges(d) {
        let h = "";
        for (const x of [d.s, d.vi, d.f]) if (x) h += '<span class="xy-nav-badge">' + esc(x) + "</span>";
        return h;
    }
    clusterHtml(c) {
        let h = '<div class="xy-nav-detail-title">' + esc(c.name) + " · " + c.count + " 篇</div>";
        h += '<div class="xy-nav-detail-row">' +
            '<span class="xy-nav-badge">方向：' + esc(c.track) + "</span>" +
            (c.group ? '<span class="xy-nav-badge">小组：' + esc(c.group) + "</span>" : "") +
            '<span class="xy-nav-badge">均深 ' + c.avgDepth + "</span>" +
            '<span class="xy-nav-badge">最近创建 ' + fmtDate(c.last) + "</span></div>";
        const docs = c.docs || [];
        h += '<div class="xy-nav-detail-path" style="margin-top:8px;">代表笔记（' + docs.length + " 篇，点击直接打开）：</div>";
        for (let i = 0; i < docs.length && i < 20; i++) {
            const n = docs[i];
            h += '<div class="xy-nav-noterow"><a class="xy-nav-link" role="button" data-open="' + esc(n.p) + '">' + esc(n.ti || n.p) + "</a>" +
                '<span class="xy-nav-notehint">深度 ' + (n.d == null ? "—" : n.d) + "</span></div>";
        }
        if (docs.length > 20) h += '<div class="xy-nav-notehint">…还有 ' + (docs.length - 20) + " 篇，重新扫描后可在此查看完整簇</div>";
        return h;
    }
    groupHtml(tNode, g) {
        let h = '<div class="xy-nav-detail-title">' + (g.isLearn ? "建议学习" : esc(g.name)) + "</div>";
        h += '<div class="xy-nav-detail-row">' +
            '<span class="xy-nav-badge">方向：' + esc(tNode.name) + "</span>" +
            '<span class="xy-nav-badge">' + g.clusterCount + " 簇</span>" +
            (g.isLearn ? "" : '<span class="xy-nav-badge">' + g.count + " 篇</span>") + "</div>";
        if (g.isLearn) {
            h += '<div class="xy-nav-detail-sm">这些是还没在已完成笔记里出现、建议补上的技能枝节。学完写一篇标为「完成」的笔记再重新扫描，它们会从虚线块变成实色块。</div>';
            for (const c of g.cells) {
                h += '<div class="xy-nav-noterow"><span>' + esc(c.name) + "</span></div>";
            }
            return h;
        }
        h += '<div class="xy-nav-detail-path" style="margin-top:8px;">技能簇（点击看代表笔记）：</div>';
        const sorted = g.cells.slice().sort((a, b) => b.count - a.count);
        for (const c of sorted) {
            h += '<div class="xy-nav-noterow"><a class="xy-nav-link" role="button" data-pick-cluster="' + esc(c.name) + '">' + esc(c.name) + "</a>" +
                '<span class="xy-nav-notehint">' + c.count + " 篇 · 均深 " + c.avgDepth + "</span></div>";
        }
        return h;
    }
    trackHtml(t) {
        let h = '<div class="xy-nav-detail-title">方向：' + esc(t.name) + "</div>";
        h += '<div class="xy-nav-detail-row">' +
            '<span class="xy-nav-badge">' + t.groups.length + " 小组</span>" +
            '<span class="xy-nav-badge">' + t.clusterCount + " 簇</span>" +
            '<span class="xy-nav-badge">' + t.count + " 篇</span></div>";
        h += '<div class="xy-nav-detail-path" style="margin-top:8px;">小组长（点击查看该组技能簇）：</div>';
        for (const g of t.groups) {
            h += '<div class="xy-nav-noterow"><a class="xy-nav-link" role="button" data-pick-group="' + esc(g.name) + '" data-track="' + esc(t.name) + '">' +
                esc(g.name) + "</a>" +
                '<span class="xy-nav-notehint">' + g.clusterCount + " 簇" + (g.isLearn ? "" : " · " + g.count + " 篇") + "</span></div>";
        }
        return h;
    }
    learnHtml(d) {
        let h = '<div class="xy-nav-detail-title">建议学习：' + esc(d.name) + "</div>";
        h += '<div class="xy-nav-detail-row">' +
            '<span class="xy-nav-badge">方向：' + esc(d.track) + "</span>" +
            '<span class="xy-nav-badge">尚未在已完成笔记中出现</span></div>';
        if (d.why) h += '<div class="xy-nav-detail-sm"><b>推荐理由：</b>' + esc(d.why) + "</div>";
        if (d.related && d.related.length) {
            h += '<div class="xy-nav-detail-sm"><b>基于你已掌握的：</b>' + esc(d.related.join("、")) + "</div>";
        }
        h += '<div class="xy-nav-detail-sm">学完并写一篇标为「完成」的笔记后，重新扫描它就从建议移入已掌握，并长出新的相关建议。</div>';
        return h;
    }

    /* 导出 Markdown 笔记到库根下的导出目录并打开；失败则降级为复制到剪贴板 */
    async writeExport(md, fname) {
        const dir = String(this.plugin.settings.exportDir || "docs-nav-exports").replace(/[\\/]+$/, "");
        const path = dir ? dir + "/" + fname : fname;
        try {
            if (dir && !(await this.app.vault.adapter.exists(dir))) await this.app.vault.adapter.mkdir(dir);
            await this.app.vault.adapter.write(path, md);
            const f = this.app.vault.getAbstractFileByPath(path);
            if (f instanceof obsidian_1.TFile) this.app.workspace.getLeaf("tab").openFile(f);
            new obsidian_1.Notice("已导出：" + path);
        } catch (e) {
            this.copyText(md, () => new obsidian_1.Notice("写入失败，已把清单复制到剪贴板"));
        }
    }
    ymdNow() {
        const now = new Date();
        return now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
    }
    async exportList(kind) {
        const md = this.buildExportMd(kind);
        const kindName = kind === "learn" ? "学习清单" : "技能清单";
        await this.writeExport(md, kindName + "-" + this.ymdNow() + ".md");
    }
    async exportCondensed(opts) {
        const md = this.buildCondensedMd(opts || {});
        await this.writeExport(md, "文章精简内容-" + this.ymdNow() + ".md");
    }
    /* 把所有笔记的 AI 标题 / 短摘要 / 长摘要按勾选项汇总成一份精简 Markdown（全部元数据字段，不读正文） */
    buildCondensedMd(opts) {
        const o = opts || {};
        const notes = [];
        const walk = (node) => {
            if (!node) return;
            if (Array.isArray(node.children) && node.children.length) {
                for (const ch of node.children) walk(ch);
                return;
            }
            if (node.p && /\.md$/i.test(node.p)) notes.push(node);
        };
        walk(this.data && this.data.full);
        const clean = (x) => String(x == null ? "" : x).replace(/\s*\n+\s*/g, " ").trim();
        const picked = [];
        if (o.title) picked.push("AI 标题");
        if (o.short) picked.push("短摘要");
        if (o.long) picked.push("长摘要");
        let out = "# 文章精简内容 · " + this.ymdNow() + "\n\n";
        out += "> 来源：白名单下 " + notes.length + " 篇笔记的 `files/metadata.json`；已选：" + (picked.join("、") || "无") + "。\n\n";
        let n = 0;
        for (const x of notes) {
            n++;
            out += "## " + n + ". " + (clean(x.name) || clean(x.p)) + "\n";
            out += "- 路径：`" + String(x.p || "") + "`\n";
            if (o.title && clean(x.ttl)) out += "- **AI 标题**：" + clean(x.ttl) + "\n";
            if (o.short && clean(x.smf)) out += "- **短摘要**：" + clean(x.smf) + "\n";
            if (o.long && clean(x.sl)) out += "- **长摘要**：" + clean(x.sl) + "\n";
            out += "\n";
        }
        return out;
    }

    buildExportMd(kind) {
        const now = new Date();
        const ymd = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
        const skill = this.data.skill;
        const learn = this.data.learn || buildLearnSuggestions(skill.clusters, this.plugin.settings);
        if (kind === "learn") {
            const byTrack = new Map();
            for (const x of learn.items) {
                if (!byTrack.has(x.track)) byTrack.set(x.track, []);
                byTrack.get(x.track).push(x);
            }
            let out = "# 学习清单 · " + ymd + "\n\n";
            out += "> 共 " + learn.total + " 项建议，按方向分组。学完并写笔记标为「完成」后重新扫描会自动移出。\n\n";
            for (const [track, items] of [...byTrack.entries()].sort((a, b) => b[1].length - a[1].length)) {
                out += "## " + track + "（" + items.length + "）\n";
                for (const x of items) {
                    out += "- [ ] **" + x.name + "**" + (x.why ? " —— " + x.why : "") +
                        (x.related && x.related.length ? "（可衔接：" + x.related.join("、") + "）" : "") + "\n";
                }
                out += "\n";
            }
            return out;
        }
        const tracks = buildTaxonomyTree(skill.clusters, this.plugin.settings);
        let out = "# 技能清单 · " + ymd + "\n\n";
        out += "> " + skill.doneDocs + " 篇完成笔记，聚合出 " + skill.clusters.length + " 个技能簇、" + tracks.length + " 个方向。\n\n";
        for (const t of tracks) {
            out += "## " + t.name + "（" + t.groups.length + " 组 · " + t.clusterCount + " 簇 · " + t.count + " 篇）\n";
            for (const g of t.groups) {
                out += "### " + g.name + "（" + g.clusters.length + " 簇）\n";
                out += g.clusters.slice().sort((a, b) => b.count - a.count)
                    .map((c) => c.name + "(" + c.count + ")").join("、") + "\n\n";
            }
            out += "\n";
        }
        return out;
    }
}

/* ---------------- 设置页 ---------------- */
class DocsNavSettingTab extends obsidian_1.PluginSettingTab {
    constructor(app, plugin) {
        super(app, plugin);
        this.plugin = plugin;
    }
    display() {
        const { containerEl } = this;
        containerEl.empty();
        containerEl.createEl("h2", { text: "知识库导航 · 设置" });
        new obsidian_1.Setting(containerEl)
            .setName("白名单目录")
            .setDesc("只扫描该目录下的 Markdown 笔记，元数据读每篇同目录 files/metadata.json（默认 00-files-diy-files-diy-files-diy-files-diy）")
            .addText((t) => t.setValue(this.plugin.settings.rootFolder).onChange(async (v) => {
                this.plugin.settings.rootFolder = v.trim() || "00-files-diy-files-diy-files-diy-files-diy";
                await this.plugin.saveSettings();
            }));
        new obsidian_1.Setting(containerEl)
            .setName("技能树 · 成簇阈值")
            .setDesc("一个标签至少出现在多少篇「完成」笔记里才算技能簇（1–10，默认 1 = 分叉最多）")
            .addSlider((s) => s.setLimits(1, 10, 1).setValue(this.plugin.settings.minDocsPerSkill).setDynamicTooltip()
                .onChange(async (v) => { this.plugin.settings.minDocsPerSkill = v; await this.plugin.saveSettings(); }));
        new obsidian_1.Setting(containerEl)
            .setName("小组长 · 最少成组簇数")
            .setDesc("同一小组少于该簇数就并入该方向的「其他」组（2–10，默认 4）；越大组越少越粗")
            .addSlider((s) => s.setLimits(2, 10, 1).setValue(this.plugin.settings.minGroupClusters || 4).setDynamicTooltip()
                .onChange(async (v) => { this.plugin.settings.minGroupClusters = v; await this.plugin.saveSettings(); }));
        new obsidian_1.Setting(containerEl)
            .setName("学习树 · 显示建议学习枝节")
            .setDesc("在矩形树图里用虚线浅块显示尚未掌握、但建议学习的技能；面板上也有快捷开关")
            .addToggle((t) => t.setValue(!!this.plugin.settings.showLearning)
                .onChange(async (v) => { this.plugin.settings.showLearning = v; await this.plugin.saveSettings(); }));
        new obsidian_1.Setting(containerEl)
            .setName("学习树 · 每个方向最多建议数")
            .setDesc("每个方向最多列出多少条建议学习技能（1–20，默认 12）")
            .addSlider((s) => s.setLimits(1, 20, 1).setValue(this.plugin.settings.maxLearnPerTrack).setDynamicTooltip()
                .onChange(async (v) => { this.plugin.settings.maxLearnPerTrack = v; await this.plugin.saveSettings(); }));
        new obsidian_1.Setting(containerEl)
            .setName("清单导出目录")
            .setDesc("导出技能清单 / 学习清单 / 文章精简内容到库根下该目录（默认 docs-nav-exports，不进 files-diy 白名单）")
            .addText((t) => t.setValue(this.plugin.settings.exportDir || "docs-nav-exports").onChange(async (v) => {
                this.plugin.settings.exportDir = v.trim() || "docs-nav-exports";
                await this.plugin.saveSettings();
            }));
    }
}

/* ---------------- 插件入口 ---------------- */
class DocsNavPlugin extends obsidian_1.Plugin {
    async onload() {
        await this.loadSettings();
        this.registerView(VIEW_TYPE, (leaf) => new NavView(leaf, this));
        const ribbonEl = this.addRibbonIcon("git-fork", "知识库导航图", () => this.activateView());
        ribbonEl.addClass("xyblue135-ribbon", "xyblue135-ai");
        this.addCommand({ id: "open", name: "打开知识库导航图", callback: () => this.activateView() });
        this.addSettingTab(new DocsNavSettingTab(this.app, this));
    }
    onunload() { }
    async loadSettings() {
        this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    }
    async saveSettings() {
        await this.saveData(this.settings);
    }
    async activateView() {
        const { workspace } = this.app;
        let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
        if (!leaf) {
            leaf = workspace.getLeaf("tab");
            await leaf.setViewState({ type: VIEW_TYPE, active: true });
        }
        workspace.revealLeaf(leaf);
    }
}

module.exports = DocsNavPlugin;
