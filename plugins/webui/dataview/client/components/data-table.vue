<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<template>
  <div class="content-right" v-loading="state.loading">
    <div class="header">
      <span class="table-title">
        {{ name }} {{
          table?.size
            ? `(${formatSize(table?.size ?? 0)})`
            : ''
        }}
      </span>
      <div class="operations">
        <span v-if="existChanges">
          <el-button type="primary" :disabled="!existValidChanges" @click="onSubmitChanges">{{ t('dataview.table.apply') }}</el-button>
          <el-button type="danger" @click="onCancelChanges">{{ t('dataview.table.cancel') }}</el-button>
        </span>
        <span v-else>{{ t('dataview.table.hint') }}</span>
      </div>
    </div>
    <el-table
      :data="tableData"
      class="data-table"
      style="width: 100%"
      height="100%"
      :border="true"
      :cell-class-name="({ row, column, rowIndex }) => isCellChanged({ row, column, $index: rowIndex }, false)
        ? 'cell-changed'
        : ''
      "
      :cell-style="getCellStyle"
      @sort-change="onSort"
      @cell-dblclick="onOuterCellClick"
    >
      <el-table-column
        v-for="fName in Object.keys(table?.fields ?? {})"
        :key="fName"
        :sortable="existChanges ? false : 'custom'"
        :prop="fName"
        :label="fName"
        :fixed="table?.primary.includes(fName) ?? false"
        :resizable="true"
      >
        <template #header="{ column }">
          {{ column.label }}
          <div class="insertion" @click.stop>
            <component
              :is="columnInputAttr[column.label]?.is"
              @click.stop
              v-model="state.newRow[column.label]"
              v-bind="columnInputAttr[column.label]?.attrs || {}"
              size="small"
            ></component>
          </div>
        </template>
        <template #default="scope">
          <template v-if="isCellChanged(scope, false)">
            <component
              :is="columnInputAttr[scope.column.label]?.is"
              ref="changedCells"
              :model-value="state.changes[scope.$index]?.[scope.column.label]?.model"
              @update:model-value="onCellModelUpdate(scope, $event)"
              v-bind="columnInputAttr[scope.column.label]?.attrs || {}"
              size="small"
            >
              <template #suffix>
                <k-button frameless type="danger" @click="onCancelInput(scope)">
                  <k-icon name="times-full"></k-icon>
                </k-button>
              </template>
            </component>
          </template>
          <div v-else-if="['string', 'text', 'json', 'list'].includes(table?.fields[fName]?.deftype ?? '')" @parent-dblclick="onCellDblClick(scope)" class="inner-cell">
            <el-tooltip :show-after="300" popper-class="tooltip-popper">
              <template #content>{{ renderCell(fName, scope) }}</template>
            {{
              renderCell(fName, scope)
            }}
            </el-tooltip>
          </div>
          <div v-else @parent-dblclick="onCellDblClick(scope)" class="inner-cell">
            {{
              renderCell(fName, scope)
            }}
          </div>
        </template>
      </el-table-column>
      <el-table-column :label="t('dataview.table.operations')" width="60" fixed="right" align="center">
        <template #header="{ column }">
          {{ column.label }}
          <div class="insertion" @click.stop>
            <k-button frameless :disabled="!newRowValid || existChanges" @click="onInsertRow">{{ t('dataview.table.insert') }}</k-button>
          </div>
        </template>

        <template #default="scope">
          <el-popconfirm
            @confirm="onDeleteRow(scope)"
            :title="t('dataview.table.removeTitle')"
            :confirm-button-text="t('dataview.table.confirm')"
            :cancel-button-text="t('dataview.table.dismiss')"
          >
            <template #reference>
              <k-button frameless type="danger" :disabled="existChanges">
                <k-icon name="times-full"></k-icon>
              </k-button>
            </template>
          </el-popconfirm>
        </template>
      </el-table-column>
    </el-table>
    <!-- pageSizes[0] 在 noUncheckedIndexedAccess 下为 number | undefined，
      按条件展开收敛传参，避开 exactOptionalPropertyTypes 的 undefined 传值 -->
    <el-pagination
      layout="total, sizes, prev, pager, next, jumper"
      :small="true"
      :total="table?.count ?? 0"
      :page-sizes="pageSizes"
      v-bind="pageSizes[0] !== undefined ? { defaultPageSize: pageSizes[0] } : {}"
      v-model:page-size="state.pageSize"
      :default-current-page="1"
      v-model:current-page="currPage"
      :disabled="existChanges"
    ></el-pagination>
  </div>
</template>

<script lang="ts" setup>
/*
 * 数据表视图：分页展示单张表的数据行，支持按列排序、按新行输入过滤、
 * 双击单元格就地编辑（应用前经校验）、插入与删除行；列头带新行输入框，
 * 编辑态单元格由动态组件（el-input / el-date-picker / el-time-picker）
 * 承载，字段类型经类型染色配置着色。
 */

import { type Dict, message, pick, store, useConfig } from "@koishi-ce/client";
import {
    type ComputedRef,
    type CSSProperties,
    computed,
    nextTick,
    reactive,
    ref,
    watch,
    watchEffect,
} from "vue";
import { useI18n } from "vue-i18n";
import { schema } from "../config.ts";
import { formatSize, handleError, sendQuery } from "../utils.ts";
import {
    type CellModel,
    fromModelValue,
    renderCellValue,
    toModelValue,
} from "./cell.ts";
import { type ColumnInput, createColumnInputs } from "./column-inputs.ts";

const { t } = useI18n();

export interface TableStatus {
    loading: boolean;
    pageSize: number;
    offset: number;
    sort: SortState | null;
    changes: ChangesState;
    newRow: Record<string, CellModel>;
}

export type SortState = {
    field: string;
    order: "ascending" | "descending";
};

/** 行号 => 字段名 => 输入模型（暂存未提交的修改）；键声明为 string 以容纳 for-in 遍历出的行号键 */
export type ChangesState = Record<string, Record<string, { model: CellModel }>>;

const state = reactive<TableStatus>({
    loading: true,
    pageSize: 30,
    offset: 0,
    sort: null,
    changes: {},
    newRow: {},
});

const pageSizes = [30, 50, 100, 150, 200, 500, 1000];

const props = defineProps<{
    name: string;
    filter: boolean;
    color: boolean;
}>();

const table = computed(() => store.database?.tables[props.name]);

watchEffect(() => {
    state.pageSize = state.pageSize || (pageSizes[0] ?? 30);
});
watch(
    () => state.pageSize,
    (v) => {
        state.offset = Math.floor(state.offset / v) * v;
    },
);
watch(
    () => table.value?.fields,
    (v) => {
        for (const fName in v) {
            if (!(fName in state.newRow)) state.newRow[fName] = "";
        }
    },
    { immediate: true },
);

// 单元格进入编辑态时，聚焦最后渲染出的输入框
const changedCells = ref<Array<{ focus: () => void }>>([]);
watch(
    () => changedCells.value.length,
    (v) => {
        if (v) changedCells.value[v - 1]?.focus();
    },
);

// 作为异步 computed 使用的数据行（分页 + 排序 + 可选过滤）
const tableData = ref<Record<string, unknown>[]>([]);

async function updateData() {
    if (!props.name) return;
    state.loading = true;
    // 排序形态对齐 minato Cursor.sort（字段名 → 方向的字典）；无排序时为 null
    const querySort: Partial<Record<string, "asc" | "desc">> | null =
        state.sort && {
            [state.sort.field]: {
                ascending: "asc" as const,
                descending: "desc" as const,
            }[state.sort.order],
        };
    const modifier = {
        offset: state.offset,
        limit: state.pageSize,
        sort: querySort,
    };
    try {
        const row = props.filter ? getNewRowValues() : {};
        tableData.value = await sendQuery(
            "get",
            props.name as never,
            // 过滤条件形态由服务端解释，与相邻表名同走序列化边界断言
            row as never,
            // minato Cursor 在无表结构上下文（S={})的默认实例化下 sort 键
            // 退化为 never，真实调用经序列化边界送服务端按字符串键解释
            modifier as never,
        );
    } catch {
        // 忽略非法查询（如过滤条件不合法）
    }
    await nextTick();
    state.loading = false;
}
watchEffect(updateData);

/** 新行输入中已填写且通过校验的字段值（过滤查询与插入行共用） */
function getNewRowValues(): Dict<unknown> {
    return Object.keys(state.newRow).reduce<Dict<unknown>>((o, field) => {
        if (state.newRow[field]) {
            o[field] = fromModelValue(
                table.value?.fields,
                field,
                state.newRow[field],
            );
        }
        return o;
    }, {});
}

const rawConfig = useConfig();
const config = computed(() => schema(rawConfig.value));

function getCellStyle({
    column,
}: {
    column: {
        label: string;
        // cellStyle 是挂到列上下文对象上的染色缓存槽（element-plus 列对象无此字段）
        cellStyle?: CSSProperties | undefined;
    };
}): CSSProperties {
    // 未开启染色时清空缓存并返回空样式（与 el-table 的默认样式等效）
    if (!props.color) {
        column.cellStyle = undefined;
        return {};
    }
    if (column.cellStyle) return column.cellStyle;
    for (const pref of config.value.dataview?.colors ?? []) {
        if (!pref?.types) continue;
        if (
            pref.types.includes(
                table.value?.fields?.[column.label]?.deftype as never,
            )
        ) {
            return (column.cellStyle = {
                backgroundColor: pref.color ?? "",
            });
        }
    }
    return (column.cellStyle = {});
}

defineExpose({
    sendQuery,
    updateData,
});

const currPage = computed({
    get: () => Math.floor(state.offset / state.pageSize) + 1,
    set: (p) => (state.offset = (p - 1) * state.pageSize),
});

const columnInputAttr: ComputedRef<Dict<ColumnInput>> = computed(() =>
    createColumnInputs(table.value?.fields),
);

/** 仅保留通过输入校验的修改 */
const validChanges: ComputedRef<ChangesState> = computed(() => {
    const result: ChangesState = {};
    for (const i in state.changes) {
        for (const field in state.changes[i]) {
            const column = columnInputAttr.value[field];
            if (column?.attrs?.validate) {
                if (
                    !column.attrs.validate(state.changes[i][field]?.model ?? "")
                ) {
                    continue; // 跳过非法修改
                }
            }
            const change = state.changes[i][field];
            if (change) (result[i] ??= {})[field] = change;
        }
    }
    return result;
});

const existChanges = computed(() => !!Object.keys(state.changes).length);
const existValidChanges = computed(
    () => !!Object.keys(validChanges.value).length,
);
const newRowValid = computed(() => {
    for (const field in table.value?.fields) {
        const column = columnInputAttr.value[field];
        if (column?.attrs?.validate) {
            if (!column.attrs.validate(state.newRow[field] ?? "")) return false;
        }
    }
    return true;
});

function onSort(e: {
    // 签名对齐 el-table 的 sort-change 载荷（prop 与 order 均可为 null）
    prop: string | null;
    order: "ascending" | "descending" | null;
}) {
    if (e.order === null || e.prop === null) {
        state.sort = null;
    } else {
        state.sort = {
            field: e.prop,
            order: e.order,
        };
    }
}

function renderCell(field: string, scope: { row: Record<string, unknown> }) {
    return renderCellValue(table.value?.fields, field, scope.row[field]);
}

/** 判断某单元格是否有待提交的修改 */
function isCellChanged(
    scope: {
        row: Record<string, unknown>;
        column: { label: string };
        $index: number;
    },
    checkValue = true,
) {
    const { row, column, $index } = scope;
    if (state.changes[$index]?.[column.label] === undefined) return false;
    if (!checkValue) return true;
    // 上游此分支以 row.id（而非 $index）比对 model.value；现有调用均传
    // checkValue=false，该分支不会执行，这里按输入模型与原值近似比较
    return state.changes[$index]?.[column.label]?.model === row[column.label];
}

/* 外层单元格双击时把事件转发给内部 .inner-cell（借此拿到 $index） */
function onOuterCellClick(
    _row: unknown,
    _column: unknown,
    element: HTMLElement,
) {
    element
        .querySelector(".inner-cell")
        ?.dispatchEvent(new Event("parent-dblclick"));
}

function onCellDblClick(scope: {
    row: Record<string, unknown>;
    column: { label: string };
    $index: number;
}) {
    const { row, column, $index } = scope;
    if (isCellChanged(scope, false)) return; // 已有修改记录
    if (table.value?.fields[column.label]?.deftype === "binary") return;
    const record = (state.changes[$index] ??= {});
    record[column.label] = reactive({
        model: toModelValue(
            table.value?.fields,
            column.label,
            row[column.label],
        ),
    });
}

/** 编辑单元格输入模型的写回（v-model 索引链在 noUncheckedIndexedAccess 下拆写的判空赋值；无修改记录时忽略） */
function onCellModelUpdate(
    scope: {
        column: { label: string };
        $index: number;
    },
    value: CellModel,
) {
    const cell = state.changes[scope.$index]?.[scope.column.label];
    if (cell) cell.model = value;
}

/** 撤销当前单元格的修改 */
function onCancelInput(scope: { column: { label: string }; $index: number }) {
    const { column, $index } = scope;
    const record = state.changes[$index];
    if (!record) return;
    delete record[column.label];
    if (!Object.keys(record).length) delete state.changes[$index];
}

/** 撤销全部修改 */
function onCancelChanges() {
    state.changes = {};
}

async function onSubmitChanges() {
    state.loading = true;
    const submitted: {
        idx: string;
        field: string;
    }[] = [];
    for (const idx in validChanges.value) {
        try {
            // for-in 的键是 string，数组下标显式转 number（JS 隐式转换的显式化）
            const row = tableData.value[Number(idx)];
            const data: Dict<unknown> = {};
            for (const field in validChanges.value[idx]) {
                data[field] = fromModelValue(
                    table.value?.fields,
                    field,
                    validChanges.value[idx][field]?.model ?? "",
                );
            }
            await sendQuery(
                "set",
                props.name as never,
                pick(row ?? {}, table.value?.primary ?? []) as never,
                data as never,
            );

            for (const field in validChanges.value[idx]) {
                submitted.push({ idx, field });
            }
        } catch (e) {
            handleError(e, t("dataview.table.updateFailed"));
        }
    }

    // 清除已提交的修改
    for (const c of submitted) {
        delete state.changes[c.idx]?.[c.field];
    }
    for (const idx in state.changes) {
        if (!Object.keys(state.changes[idx] ?? {}).length)
            delete state.changes[idx];
    }
    await updateData();
    if (submitted.length)
        message.success(t("dataview.table.updated", [submitted.length]));
    state.loading = false;
}

async function onDeleteRow(scope: {
    row: Record<string, unknown>;
    $index: number;
}) {
    state.loading = true;
    try {
        await sendQuery(
            "remove",
            props.name as never,
            pick(scope.row, table.value?.primary ?? []) as never,
        );
        await updateData();
        message.success(t("dataview.table.removed"));
    } catch (e) {
        handleError(e, t("dataview.table.removeFailed"));
    }
    state.loading = false;
}

async function onInsertRow() {
    state.loading = true;
    try {
        const row = getNewRowValues();
        await sendQuery("create", props.name as never, row as never);
        await updateData();
        message.success(t("dataview.table.inserted"));
        for (const field in state.newRow) {
            state.newRow[field] = "";
        }
    } catch (e) {
        handleError(e, t("dataview.table.insertFailed"));
    }
    state.loading = false;
}
</script>

<style lang="scss" scoped>

.content-right {
  display: flex;
  gap: 1em;
  align-items: center;
  flex-direction: column;
  padding: 2rem;
  max-width: 100%;
  max-height: 100%;
  height: 100%;
  box-sizing: border-box;
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  .table-title {
    font-weight: bold;
    font-size: 1.6em;
  }
}
.operations {
  .el-button:last-child {
    margin-right: 0;
  }
}
.insertion {
  float: left;
  width: 100%;
  margin-top: 0.5em;
}
</style>

<style lang="scss">
.data-table {
  .el-date-editor.el-input,
  .el-date-editor.el-input__inner {
    width: 100%;
  }
  .el-table__cell {
    padding: 4px 0;
  }
  .cell {
    word-break: keep-all;
    white-space: nowrap;
    line-height: 1.2;
  }
  .cell-changed {
    &.el-table__cell {
      padding: 0 2px;
    }

    .cell,
    .cell:first-child {
      padding: 0;
    }
  }

  .hover-row td {
    filter: brightness(0.95);
  }

  .el-input {
    .k-icon {
      display: block;
    }
  }
}

.tooltip-popper {
  max-width: 90%;
}
</style>
