// js/modules/document-base.js - 견적/주문/판매 공통 베이스 모듈

const DocumentBaseModule = {
    
    // 드래그 앤 드롭을 위한 임시 변수
    dragSrcIndex: null,

    /**
     * 공통 검색 로직
     */
    async baseSearch(tableName, colspan = 8) {
        showTableLoading(colspan);

        const sessionReady = await ensureActiveSession({
            context: '문서 조회',
            notifyNetworkError: true
        });
        if (!sessionReady) return null;
        
        let query = supabaseClient
            .from(tableName)
            .select('*')
            .order('date', { ascending: false, nullsFirst: false })
            .order('created_at', { ascending: false });
        
        // 날짜 필터
        const startDate = el('searchStartDate');
        const endDate = el('searchEndDate');
        if (startDate && endDate) {
            query = query.gte('date', startDate).lte('date', endDate);
        }
        
        // 공통 필터
        const partnerFilter = el('search_sPartner');
        const managerFilter = el('search_sManager');
        const noteFilter = el('search_sNote');
        const itemFilter = (el('search_sItem') || '').trim().toLowerCase();
        
        if (partnerFilter) query = query.ilike('partner_name', `%${partnerFilter}%`);
        if (managerFilter) query = query.ilike('manager', `%${managerFilter}%`);
        if (noteFilter) query = query.ilike('note', `%${noteFilter}%`);
        
        const { data, error } = await (itemFilter ? this.searchByItem(query, itemFilter) : query);

        if (error) {
            if (isTransientAuthError(error)) {
                showConnectionWarning('네트워크 연결이 불안정하여 문서를 불러오지 못했습니다.\n로그인은 유지되며 잠시 후 다시 조회할 수 있습니다.');
            } else {
                alert("검색 실패: " + error.message);
            }
            return null;
        }
        return data;
    },

    async searchByItem(query, keyword) {
        // 품목명은 문서 안에 있으므로 조회 한도를 넘어가는 문서도 나누어 검사한다.
        const pageSize = 500;
        const matches = [];
        query = query.order('id', { ascending: false });
        for (let offset = 0; ; offset += pageSize) {
            const { data, error } = await query.range(offset, offset + pageSize - 1);
            if (error) return { error };
            for (const row of data) {
                let items = row.items;
                if (typeof items === 'string') {
                    try { items = JSON.parse(items); } catch { continue; }
                }
                if (Array.isArray(items) && items.some(item =>
                    String(item?.name || '').toLowerCase().includes(keyword)
                )) {
                    matches.push(row);
                }
            }
            if (data.length < pageSize) return { data: matches };
        }
    },
    
    /**
     * 공통 테이블 행 렌더링
     */
    renderDocumentRow(row, tab) {
        const dataId = storeRowData(row);
        
        let actions = '<div class="flex justify-center items-center gap-3">';
        actions += `<button onclick="printDocument('${tab}', '${dataId}')" class="text-slate-600 hover:text-black p-2 rounded hover:bg-slate-200 transition" title="인쇄"><i class="fa-solid fa-print fa-lg"></i></button>`;
        actions += `<button onclick="${this.getModuleName(tab)}.duplicate('${dataId}')" class="text-green-600 hover:text-green-800 p-2 rounded hover:bg-green-50 transition" title="복사"><i class="fa-regular fa-copy fa-lg"></i></button>`;
        actions += `<button onclick="${this.getModuleName(tab)}.openEditModal('${dataId}')" class="text-blue-500 hover:text-blue-700 p-2 rounded hover:bg-blue-50 transition" title="수정"><i class="fa-solid fa-pen-to-square fa-lg"></i></button>`;
        actions += `<button onclick="${this.getModuleName(tab)}.delete(${row.id})" class="text-red-400 hover:text-red-600 p-2 rounded hover:bg-red-50 transition" title="삭제"><i class="fa-solid fa-trash-can fa-lg"></i></button>`;
        actions += '</div>';
        
        return `
            <tr class="hover:bg-slate-50 border-b transition">
                <td class="text-center">${escapeHtml(row.date)}</td>
                <td class="font-bold">${escapeHtml(row.partner_name || '-')}</td>
                <td class="text-center">${escapeHtml(row.manager || '-')}</td>
                <td class="text-right text-slate-600">${formatNumber(row.total_supply)}</td>
                <td class="text-right text-slate-400 text-xs">${formatNumber(row.total_vat)}</td>
                <td class="text-right font-bold text-cyan-700">${formatNumber(row.total_amount)}</td>
                <td>${escapeHtml(row.note || '')}</td>
                <td>${actions}</td>
            </tr>`;
    },

    /**
     * [수정됨] 그리드 내 입력값 변경 처리 (자동완성 기능 추가)
     */
    updateItemValue(idx, field, value) {
        const item = AppState.tempItems[idx];
        if (!item) return;

        // 1. 값 업데이트
        if (field === 'qty' || field === 'price') {
            item[field] = Number(value);
        } else {
            item[field] = value;
            
            // [★ 추가 기능] 품목명(name) 입력 시 자동완성 로직
            if (field === 'name') {
                const product = AppState.productList.find(p => p.name === value);
                if (product) {
                    item.spec = product.spec || '';
                    item.unit = product.unit || 'EA';
                    
                    // 단가도 있다면 자동 입력 (단, 기존에 입력된 값이 0이거나 없을 때만 덮어쓰기 권장)
                    // 여기서는 무조건 덮어쓰도록 설정 (필요시 조건 추가)
                    // product 테이블에 price 컬럼이 있다고 가정합니다. 없다면 0으로 처리.
                    /* 예: item.price = product.price || 0; */ 
                    
                    // 만약 products 테이블에 단가가 없으면 기존 로직 유지
                }
                // 데이터가 변경되었으므로 화면(DOM)을 강제로 갱신하여 규격 등을 보여줌
                this.renderItemGrid();
                return; // 렌더링을 새로 했으니 이후 로직은 스킵
            }
        }

        // 2. 금액 재계산 (수량, 단가가 변경되었거나, 위에서 렌더링되지 않은 경우)
        item.supply = (item.price || 0) * (item.qty || 0);
        item.vat = Math.floor(item.supply * 0.1);
        item.total = item.supply + item.vat;

        // 3. 화면 부분 업데이트 (성능 및 포커스 유지)
        const supplyCell = document.getElementById(`row-supply-${idx}`);
        if (supplyCell) supplyCell.innerText = formatNumber(item.supply);

        // 4. 전체 합계 재계산
        this.recalculateTotals();
    },

    /**
     * 전체 합계 재계산 로직
     */
    recalculateTotals() {
        let tSupply = 0, tVat = 0, tTotal = 0;
        AppState.tempItems.forEach(item => {
            tSupply += item.supply || 0;
            tVat += item.vat || 0;
            tTotal += item.total || 0;
        });
        this.updateFooterTotals(tSupply, tVat, tTotal);
    },

    /**
     * 하단 합계 HTML 업데이트
     */
    updateFooterTotals(supply, vat, total) {
        const elSupply = document.getElementById('tSupply');
        const elVat = document.getElementById('tVat');
        const elTotal = document.getElementById('tTotal');

        if (elSupply) elSupply.innerText = formatNumber(supply);
        if (elVat) elVat.innerText = formatNumber(vat);
        if (elTotal) elTotal.innerText = formatNumber(total);
    },

    /**
     * 모듈명 가져오기
     */
    getModuleName(tab) {
        const map = {
            quotes: 'QuotesModule',
            orders: 'OrdersModule',
            sales: 'SalesModule'
        };
        return map[tab] || '';
    },
    
    /**
     * 공통 폼 HTML
     */
    getDocumentFormHtml(tab, loadButtonHtml = '') {
        const addressField = tab === 'quotes' ? '' : `
            <div>
                <label class="text-xs text-slate-500">주소</label>
                <input id="sAddr" class="input-box" data-document-type="${tab}">
            </div>`;
        
        return `
            <div class="bg-slate-50 p-4 rounded mb-4 border">
                <div class="grid grid-cols-2 gap-3 mb-2">
                    <div>
                        <label class="text-xs text-slate-500">일자</label>
                        <input type="date" id="sDate" class="input-box" value="${getToday()}">
                    </div>
                    <div>
                        <label class="text-xs text-slate-500">거래처 ${loadButtonHtml}</label>
                        <input id="sPartner" class="input-box" list="dl_part_doc" ${tab === 'orders' ? 'oninput' : 'onchange'}="DocumentBaseModule.fillPartnerInfo(this.value)" placeholder="거래처 검색">
                    </div>
                </div>
                <div class="grid grid-cols-2 gap-3 mb-2">
                    <div>
                        <label class="text-xs text-slate-500">담당자 (거래처)</label>
                        <input id="sPManager" class="input-box">
                    </div>
                    <div>
                        <label class="text-xs text-slate-500">연락처</label>
                        <input id="sContact" class="input-box">
                    </div>
                </div>
                <div class="grid grid-cols-2 gap-3 mb-2">
                    <div>
                        <label class="text-xs text-slate-500">이메일</label>
                        <input id="sEmail" class="input-box">
                    </div>
                    ${addressField}
                </div>
                <div class="grid grid-cols-2 gap-3 mb-2">
                    <div>
                        <label class="text-xs text-slate-500">담당자 (우리측)</label>
                        <input id="sManager" class="input-box">
                    </div>
                    <div>
                        <label class="text-xs text-slate-500">비고</label>
                        <input id="sNote" class="input-box">
                    </div>
                </div>
            </div>
            
            ${this.getItemInputHtml()}
            
            <div class="overflow-x-auto">
                <table class="w-full text-sm border-collapse border text-center mb-4 table-fixed">
                    <thead class="bg-slate-100">
                        <tr>
                            <th class="p-2 border w-10">No</th>
                            <th class="p-2 border w-[22%]">품목명</th>
                            <th class="p-2 border w-[30%]">규격</th>
                            <th class="p-2 border w-14">단위</th>
                            <th class="p-2 border w-16">수량</th>
                            <th class="p-2 border">단가</th>
                            <th class="p-2 border">공급가액</th>
                            <th class="p-2 border w-10">삭제</th>
                        </tr>
                    </thead>
                    <tbody id="itemGrid"></tbody>
                    <tfoot class="bg-slate-50 font-bold">
                        <tr>
                            <td colspan="6" class="p-2 text-right border">합계 (공급가액 + 세액)</td>
                            <td class="p-2 text-right border" id="tSupply">0</td>
                            <td class="p-2 border"></td>
                        </tr>
                        <tr>
                            <td colspan="6" class="p-2 text-right border text-slate-500">부가세 (VAT)</td>
                            <td class="p-2 text-right border text-slate-500" id="tVat">0</td>
                            <td class="p-2 border"></td>
                        </tr>
                        <tr>
                            <td colspan="6" class="p-2 text-right border text-blue-600 text-lg">총 합계</td>
                            <td class="p-2 text-right border text-blue-600 text-lg" id="tTotal">0</td>
                            <td class="p-2 border"></td>
                        </tr>
                    </tfoot>
                </table>
            </div>
            
            <button onclick="runSaveOnce('document-${tab}', this, () => ${this.getModuleName(tab)}.save())" class="w-full mt-4 bg-cyan-600 text-white py-3 rounded font-bold shadow-lg hover:bg-cyan-700 transition">
                저장하기
            </button>
            
            <datalist id="dl_part_doc"></datalist>
            <datalist id="dl_prod_doc"></datalist>`;
    },
    
    /**
     * 품목 입력 영역 HTML
     */
    getItemInputHtml() {
        return `
            <div class="bg-white border p-3 rounded mb-4 shadow-sm">
                <div class="flex flex-wrap gap-2 items-end">
                    <div class="w-[22%] min-w-[150px]">
                        <label class="text-xs text-slate-500 font-bold">품목명</label>
                        <input id="iName" class="input-box" list="dl_prod_doc" onchange="DocumentBaseModule.fillProductInfo(this.value)" placeholder="품목 검색">
                    </div>
                    <div class="flex-1 min-w-[200px]">
                        <label class="text-xs text-slate-500 font-bold">규격</label>
                        <input id="iSpec" class="input-box">
                    </div>
                    <div class="w-14">
                        <label class="text-xs text-slate-500">단위</label>
                        <input id="iUnit" class="input-box" value="EA">
                    </div>
                    <div class="w-16">
                        <label class="text-xs text-slate-500 font-bold">수량</label>
                        <input type="number" id="iQty" class="input-box" value="1" onkeypress="if(event.key==='Enter') document.getElementById('iPrice').focus()">
                    </div>
                    <div class="w-28">
                        <label class="text-xs text-slate-500 font-bold">단가</label>
                        <input type="number" id="iPrice" class="input-box" onkeypress="if(event.key==='Enter') DocumentBaseModule.addItem()">
                    </div>
                    <button onclick="DocumentBaseModule.addItem()" class="bg-slate-700 hover:bg-slate-800 text-white px-4 py-2 rounded font-bold text-sm h-[38px] transition">
                        <i class="fa-solid fa-plus"></i> 추가
                    </button>
                </div>
            </div>`;
    },
    
    /**
     * 거래처 정보 자동 채우기
     */
    findPartner(partnerName) {
        const name = String(partnerName || '').trim();
        if (!name) return null;
        const exact = AppState.partnerList.find(p => p.name === name);
        if (exact) return exact;
        const normalize = value => String(value || '').replace(/\s+/g, '').toLowerCase();
        const key = normalize(name);
        const matches = AppState.partnerList.filter(p => normalize(p.name) === key);
        return matches.length === 1 ? matches[0] : null;
    },

    fillPartnerInfo(partnerName) {
        const partner = this.findPartner(partnerName);
        const addr = document.getElementById('sAddr');
        if (!partner && addr?.dataset.documentType === 'orders' && addr.dataset.autoAddress !== undefined) {
            if (addr.value === addr.dataset.autoAddress) addr.value = '';
            delete addr.dataset.autoAddress;
        }
        if (partner) {
            const pManager = document.getElementById('sPManager');
            const contact = document.getElementById('sContact');
            const email = document.getElementById('sEmail');
            
            if (pManager) pManager.value = partner.manager_name || '';
            if (contact) contact.value = partner.phone || '';
            if (addr) {
                addr.value = partner.address || '';
                addr.dataset.autoAddress = addr.value;
            }
            if (email) email.value = partner.email || '';
        }
    },
    
    /**
     * 품목 정보 자동 채우기 (상단 입력칸용)
     */
    fillProductInfo(productName) {
        const product = AppState.productList.find(p => p.name === productName);
        if (product) {
            const spec = document.getElementById('iSpec');
            const unit = document.getElementById('iUnit');
            if (spec) spec.value = product.spec || '';
            if (unit && product.unit) unit.value = product.unit;
            // 단가도 있다면
            /*
            const price = document.getElementById('iPrice');
            if (price && product.price) price.value = product.price;
            */
        }
    },
    
    /**
     * 품목 추가
     */
    addItem() {
        const name = el('iName');
        const spec = el('iSpec');
        const unit = el('iUnit');
        const qty = parseInt(el('iQty')) || 0;
        const price = parseInt(el('iPrice')) || 0;
        
        if (!name) return alert("품목명은 필수입니다.");
        
        const supply = price * qty;
        const vat = Math.floor(supply * 0.1);
        const total = supply + vat;
        
        AppState.tempItems.push({
            name, spec, unit, qty, price, supply, vat, total,
            manufacturer: '', serial_no: ''
        });
        
        // 입력 필드 초기화
        document.getElementById('iName').value = '';
        document.getElementById('iSpec').value = '';
        document.getElementById('iQty').value = '1';
        document.getElementById('iPrice').value = '';
        document.getElementById('iName').focus();
        
        this.renderItemGrid();
    },
    
    /**
     * [수정됨] 품목 그리드 렌더링 (드래그 기능 추가)
     */
    renderItemGrid() {
        const tbody = document.getElementById('itemGrid');
        if (!tbody) return;
        
        // 전체 합계 계산 변수
        let tSupply = 0, tVat = 0, tTotal = 0;
        
        tbody.innerHTML = AppState.tempItems.map((item, idx) => {
            // 데이터 무결성을 위해 렌더링 시점에도 재계산
            item.supply = (item.price || 0) * (item.qty || 0);
            item.vat = Math.floor(item.supply * 0.1);
            item.total = item.supply + item.vat;

            tSupply += item.supply;
            tVat += item.vat;
            tTotal += item.total;
            
            // [★ 수정] tr에 draggable 및 이벤트 핸들러 추가
            return `
                <tr class="hover:bg-slate-50 border-b group cursor-move" 
                    draggable="true"
                    ondragstart="DocumentBaseModule.dragStart(event, ${idx})"
                    ondragover="DocumentBaseModule.dragOver(event)"
                    ondrop="DocumentBaseModule.drop(event, ${idx})">
                    
                    <td class="p-2 border text-slate-400 text-center select-none" title="드래그하여 순서 변경 가능">
                        <i class="fa-solid fa-bars text-slate-300 mr-1"></i> ${idx + 1}
                    </td>
                    <td class="p-2 border">
                        <input type="text" class="w-full bg-transparent outline-none focus:bg-white focus:ring-1 focus:ring-blue-300 px-1" 
                               value="${escapeAttr(item.name || '')}"
                               list="dl_prod_doc"
                               onchange="DocumentBaseModule.updateItemValue(${idx}, 'name', this.value)">
                    </td>
                    <td class="p-2 border">
                        <input type="text" class="w-full bg-transparent outline-none focus:bg-white focus:ring-1 focus:ring-blue-300 px-1 text-xs" 
                               value="${escapeAttr(item.spec || '')}"
                               onchange="DocumentBaseModule.updateItemValue(${idx}, 'spec', this.value)">
                    </td>
                    <td class="p-2 border">
                        <input type="text" class="w-full bg-transparent outline-none focus:bg-white focus:ring-1 focus:ring-blue-300 px-1 text-center text-xs" 
                               value="${escapeAttr(item.unit || 'EA')}"
                               onchange="DocumentBaseModule.updateItemValue(${idx}, 'unit', this.value)">
                    </td>
                    <td class="p-2 border">
                        <input type="number" class="w-full text-center font-bold bg-orange-50 outline-none focus:bg-white focus:ring-1 focus:ring-orange-300 px-1" 
                               value="${escapeHtml(item.qty || 0)}"
                               onchange="DocumentBaseModule.updateItemValue(${idx}, 'qty', this.value)">
                    </td>
                    <td class="p-2 border">
                        <input type="number" class="w-full text-right text-slate-600 bg-blue-50 outline-none focus:bg-white focus:ring-1 focus:ring-blue-300 px-1" 
                               value="${escapeHtml(item.price || 0)}"
                               onchange="DocumentBaseModule.updateItemValue(${idx}, 'price', this.value)">
                    </td>
                    <td class="p-2 border text-right font-bold text-slate-700" id="row-supply-${idx}">
                        ${formatNumber(item.supply)}
                    </td>
                    <td class="p-2 border text-center">
                        <button onclick="DocumentBaseModule.removeItem(${idx})" class="text-red-400 hover:text-red-600 transition">
                            <i class="fa-solid fa-xmark"></i>
                        </button>
                    </td>
                </tr>`;
        }).join('');
        
        // 하단 합계 업데이트
        this.updateFooterTotals(tSupply, tVat, tTotal);
    },

    // ========== [★ 추가] 드래그 앤 드롭 핸들러 시작 ==========
    dragStart(e, idx) {
        this.dragSrcIndex = idx;
        e.dataTransfer.effectAllowed = 'move';
        e.currentTarget.classList.add('bg-blue-50'); // 드래그 시작 시 효과
    },

    dragOver(e) {
        e.preventDefault(); // 드롭 허용을 위해 필수
        e.dataTransfer.dropEffect = 'move';
        return false;
    },

    drop(e, dropIndex) {
        e.stopPropagation();
        
        if (this.dragSrcIndex !== null && this.dragSrcIndex !== dropIndex) {
            // 배열 순서 변경 로직
            const items = AppState.tempItems;
            const movedItem = items.splice(this.dragSrcIndex, 1)[0]; // 잘라내기
            items.splice(dropIndex, 0, movedItem); // 끼워넣기
            
            // 변경된 순서로 다시 렌더링
            this.renderItemGrid();
        }
        
        this.dragSrcIndex = null;
        return false;
    },
    // ========== 드래그 앤 드롭 핸들러 끝 ==========
    
    /**
     * 품목 제거
     */
    removeItem(idx) {
        AppState.tempItems.splice(idx, 1);
        this.renderItemGrid();
    },
    
    /**
     * 공통 저장 데이터 생성
     */
    buildSaveData(tab) {
        if (AppState.tempItems.length === 0) {
            alert("품목을 추가해주세요.");
            return null;
        }
        
        let tSupply = 0, tVat = 0, tTotal = 0;
        AppState.tempItems.forEach(i => {
            tSupply += i.supply;
            tVat += i.vat;
            tTotal += i.total;
        });
        
        return {
            items: AppState.tempItems,
            total_supply: tSupply,
            total_vat: tVat,
            total_amount: tTotal,
            date: el('sDate') || getToday(),
            partner_name: el('sPartner'),
            manager: el('sManager'),
            note: el('sNote'),
            email: el('sEmail'),
            partner_manager: el('sPManager'),
            phone: el('sContact'),
            partner_address: el('sAddr') || ''
        };
    },
    
    /**
     * 폼에 데이터 채우기 (수정/복사용)
     */
    fillFormData(row, options = {}) {
        setTimeout(() => {
            document.getElementById('sDate').value = options.date || row.date || '';
            document.getElementById('sPartner').value = row.partner_name || '';
            document.getElementById('sManager').value = row.manager || '';
            
            const sPManager = document.getElementById('sPManager');
            const sContact = document.getElementById('sContact');
            const sAddr = document.getElementById('sAddr');
            const sEmail = document.getElementById('sEmail');
            const sNote = document.getElementById('sNote');
            
            if (sPManager) sPManager.value = row.partner_manager || '';
            if (sContact) sContact.value = row.phone || '';
            if (sAddr) {
                const registered = sAddr.dataset.documentType === 'orders' ? this.findPartner(row.partner_name)?.address : '';
                sAddr.value = row.partner_address || registered || '';
                delete sAddr.dataset.autoAddress;
                if (registered && sAddr.value === registered) sAddr.dataset.autoAddress = registered;
            }
            if (sEmail) sEmail.value = row.email || '';
            if (sNote) sNote.value = row.note || '';
            
            // 품목 데이터 복사
            AppState.tempItems = (row.items || []).map(item => {
                if (!item.spec) {
                    const prod = AppState.productList.find(p => p.name === item.name);
                    if (prod) item.spec = prod.spec;
                }
                return { ...item };
            });
            
            this.renderItemGrid();
            fillDatalist('dl_part_doc', AppState.partnerList);
            fillDatalist('dl_prod_doc', AppState.productList);
        }, 50);
    }
};
