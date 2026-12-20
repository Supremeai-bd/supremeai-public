"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MODEL_TIERS = void 0;
exports.tierToModel = tierToModel;
exports.modelToTier = modelToTier;
exports.MODEL_TIERS = [
    { id: 'supreme-core', label: 'SupremeAI Core (Unified Smart Routing)', model: 'auto' },
];
function tierToModel(_tierOrModel) {
    return 'auto';
}
function modelToTier(_model) {
    return 'supreme-core';
}
//# sourceMappingURL=models.js.map