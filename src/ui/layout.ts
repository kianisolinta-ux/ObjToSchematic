import Split from 'split.js';

import { locales } from '../../loc/base';
import { PALETTE_ALL_RELEASE } from '../../res/palettes/all';
import { AppContext } from '../app_context';
import { Atlas } from '../atlas';
import {
    computeAssignControlState,
    computeDichromeControlVisibility,
    createAutoAssignScheduler,
    IAssignControlState,
    IAutoAssignScheduler,
    isMultiBlockWeightedAlgorithm,
} from '../auto_assign_helpers';
import { FallableBehaviour } from '../block_mesh';
import { filterBlockNamesByMaterialStyle, TMaterialFilter } from '../block_styles';
import { ArcballCamera } from '../camera';
import { ICharacterMoveInput } from '../character_camera';
import {
    IColorChartBlockCandidate,
    IColorChartBlockEntry,
    rankColorChartCandidates,
    TColorChartQuality,
} from '../color_chart_helpers';
import { RGBAUtil } from '../colour';
import { TColourStyle } from '../colour_styles';
import { AppConfig } from '../config';
import { AppRuntimeConstants } from '../constants';
import { EstimatedDimensions } from '../dimension_estimator';
import { EAppEvent, EventManager } from '../event';
import { TExporters } from '../exporters/exporters';
import { InteractionManager, TInteractionTarget } from '../interaction';
import { LOC, Localiser, TLocalisedString } from '../localiser';
import { MaterialMapManager } from '../material-map';
import { MaterialType } from '../mesh';
import {
    clampThresholdByte,
    deleteCustomMonochromePattern,
    generatePresetCustomGrid,
    ICustomMonochromePattern,
    isBuiltinMonochromePatternId,
    loadCustomMonochromePatterns,
    MONOCHROME_PARAM_RANGES,
    MONOCHROME_PATTERN_SPECS,
    renderPatternPreviewPixels,
    resamplePatternToGrid,
    saveCustomMonochromePattern,
    TBuiltinMonochromePatternId,
    TMonochromePatternId,
    TMonochromeProjection,
} from '../monochrome_patterns';
import { MeshType, Renderer } from '../renderer';
import {
    ISceneLight,
    MAX_SCENE_LIGHTS,
    TSceneLightType,
} from '../scene_lights';
import {
    computeVisibleSidebarSections,
    SIDEBAR_FILTER_SECTIONS,
    toggleSidebarSection,
    TSidebarSectionId,
} from '../sidebar_filter';
import { EAction } from '../util';
import { ASSERT } from '../util/error_util';
import { LOG } from '../util/log_util';
import { TAxis, TDichromeThresholdMode } from '../util/type_util';
import { TBlockSelectionAlgorithm, TDithering, TLightingPlacement, TLightingScope } from '../util/type_util';
import { UIUtil } from '../util/ui_util';
import { Vector3 } from '../vector';
import { TVoxelOverlapRule } from '../voxel_mesh';
import { computeVoxelPostControlState } from '../voxel_post_helpers';
import { IMorphModifierStep, TMorphStepMode, TVoxelMirrorAxis } from '../voxel_postprocess';
import { TVoxelisers } from '../voxelisers/voxelisers';
import { PreviewParams, TReplaceMode, TReplaceScope } from '../worker_types';
import { bindCameraScaleHud, buildCameraScaleHudHTML, ICameraScaleHudBinding } from './camera_scale_hud';
import { CharacterPhysicsHUD } from './character_physics_hud';
import { ButtonComponent } from './components/button';
import { CheckboxComponent } from './components/checkbox';
import { ComboboxComponent } from './components/combobox';
import { ConfigComponent } from './components/config';
import { DichromeMonochromeBlocksComponent } from './components/dichrome_mono_blocks';
import { DichromePaletteComponent } from './components/dichrome_palette';
import { DimensionsReadoutComponent } from './components/dimensions_readout';
import { FileComponent } from './components/file_input';
import { HeaderComponent } from './components/header';
import { PaletteComponent } from './components/palette';
import { PlaceholderComponent } from './components/placeholder';
import { PreviewComponent } from './components/preview';
import { RadialToneDistributionComponent } from './components/radial_tone';
import { RotationAlgorithmComponent } from './components/rotation_algorithm';
import { SliderComponent } from './components/slider';
import { SolidMaterialComponent } from './components/solid_material';
import { TextInputComponent } from './components/text_input';
import { TexturedMaterialComponent } from './components/textured_material';
import { ToolbarItemComponent } from './components/toolbar_item';
import { VectorComponent } from './components/vector';
import { AppConsole } from './console';
import { ExperimentalModeManager } from './experimental_mode';
import { AppIcons } from './icons';
import { HTMLBuilder, MiscComponents } from './misc';
import { PaintingPanel } from './painting_panel';
import { SculptingPanel } from './sculpting_panel';

export type Group = {
    id: string,
    label: TLocalisedString;
    components: { [key: string]: ConfigComponent<any, any> };
    componentOrder: string[];
    execButton?: ButtonComponent;
}

export interface ToolbarGroup {
    components: { [key: string]: ToolbarItemComponent };
    componentOrder: string[];
}

export class UI {
    private _scaleHudEl: HTMLElement | null = null;
    private _scaleHudBinding: ICameraScaleHudBinding | null = null;

    /* Singleton */
    private static _instance: UI;
    public static get Get() {
        return this._instance || (this._instance = new this());
    }

    public constructor() {
        const languageComponents = new ComboboxComponent<string>()
            .setLabel('settings.components.language')
            .addValueChangedListener((newLanguageCode) => {
                AppConsole.info(LOC('settings.changing_language'));
                Localiser.Get.changeLanguage(newLanguageCode);
            });

        locales.forEach((locale) => {
            languageComponents.addItem({
                displayText: locale.display_name,
                payload: locale.language_code,
            });
        });
        this._ui.settings.components.language = languageComponents;

        EventManager.Get.add(EAppEvent.onLanguageChanged, () => {
            this._handleLanguageChange();
        });

        EventManager.Get.add(EAppEvent.onTaskProgress, (e: any) => {
            const lastAction = this._appContext?.getLastAction();
            if (lastAction !== undefined) {
                this.getActionButton(lastAction)?.setProgress(e[1]);
            }
        });

        this._autoAssignScheduler = createAutoAssignScheduler({
            debounceMs: 160,
            canRun: () => this.canRunAutoAssign(),
            runAssign: async () => {
                await this._appContext?.runAutoAssign();
            },
            isBusyExternally: () => this._appContext?.isActionBusy() ?? false,
        });
    }

    public uiOrder = ['settings', 'import', 'materials', 'voxelise', 'voxelPost', 'assign', 'preview', 'export'];
    public _ui = {
        'settings': {
            id: 'settings',
            label: LOC('settings.heading'),
            components: {
                'language': new ComboboxComponent<string>(), // Handled in constructor
                'overrideHeight': new SliderComponent()
                    .setMin(16)
                    .setMax(10000)
                    .setDefaultValue(380)
                    .setDecimals(0)
                    .setStep(1)
                    .setLabel('settings.components.overrideHeight')
                    .addValueChangedListener((newValue) => {
                        AppConfig.Get.CONSTRAINT_MAXIMUM_HEIGHT = newValue;
                    }),
            },
            componentOrder: ['language', 'overrideHeight'],
        },
        'import': {
            id: 'import',
            label: LOC('import.heading'),
            components: {
                'input': new FileComponent()
                    .setLabel('import.components.input')
                    .addValueChangedListener(() => {
                        this.getActionButton(EAction.Import)?.setEnabled(true);
                    }),
                'rotation': new VectorComponent()
                    .setLabel('import.components.rotation')
                    .addValueChangedListener(() => {
                        this._appContext?.onRotationChanged();
                    })
                    .setOnMouseEnterExit((state, component) => {
                        if (state === 'exit') {
                            Renderer.Get.clearAxisToHighlight();
                        } else {
                            Renderer.Get.setAxisToHighlight(component);
                        }
                    }),
            },
            componentOrder: ['input', 'rotation'],
            execButton: new ButtonComponent()
                .setOnClick(() => {
                    this._appContext?.do(EAction.Import);
                })
                .setLabel(LOC('import.button')),
        },
        'materials': {
            id: 'materials',
            label: LOC('materials.heading'),
            components: {
            },
            componentOrder: [],
            execButton: new ButtonComponent()
                .setOnClick(() => {
                    this._appContext?.do(EAction.Materials);
                })
                .setLabel(LOC('materials.button')),
        },
        'voxelise': {
            id: 'voxelise',
            label: LOC('voxelise.heading'),
            components: {
                'constraintAxis': new ComboboxComponent<TAxis>()
                    .addItem({ payload: 'y', displayLocKey: 'voxelise.components.y_axis' })
                    .addItem({ payload: 'x', displayLocKey: 'voxelise.components.x_axis' })
                    .addItem({ payload: 'z', displayLocKey: 'voxelise.components.z_axis' })
                    .setLabel('voxelise.components.constraint_axis')
                    .addValueChangedListener((value: TAxis) => {
                        switch (value) {
                            case 'x': {
                                ASSERT(this._appContext !== undefined && this._appContext.minConstraint !== undefined && this._appContext.maxConstraint !== undefined);
                                LOG('min', this._appContext.minConstraint, 'max', this._appContext.maxConstraint);
                                this._ui.voxelise.components.size.setMin(this._appContext.minConstraint.x);
                                this._ui.voxelise.components.size.setMax(this._appContext.maxConstraint.x);
                                break;
                            }
                            case 'y': {
                                this._ui.voxelise.components.size.setMin(AppConfig.Get.CONSTRAINT_MINIMUM_HEIGHT);
                                this._ui.voxelise.components.size.setMax(AppConfig.Get.CONSTRAINT_MAXIMUM_HEIGHT);
                                break;
                            }
                            case 'z': {
                                ASSERT(this._appContext !== undefined && this._appContext.minConstraint !== undefined && this._appContext.maxConstraint !== undefined);
                                LOG('min', this._appContext.minConstraint, 'max', this._appContext.maxConstraint);
                                this._ui.voxelise.components.size.setMin(this._appContext.minConstraint.z);
                                this._ui.voxelise.components.size.setMax(this._appContext.maxConstraint.z);
                                break;
                            }
                        }
                        this._appContext?.updateEstimatedVoxelDimensions(false);
                    }),
                'size': new SliderComponent()
                    .setMin(3)
                    .setMax(380)
                    .setDefaultValue(80)
                    .setDecimals(0)
                    .setStep(1)
                    .setCommitTypedValueOnBlur()
                    .setLabel('voxelise.components.size')
                    .addValueChangedListener(() => {
                        this._appContext?.updateEstimatedVoxelDimensions(false);
                    }),
                'dimensionsReadout': new DimensionsReadoutComponent()
                    .setLabel('voxelise.components.dimensions'),
                'voxeliser': new ComboboxComponent<TVoxelisers>()
                    .addItem({ payload: 'bvh-ray', displayLocKey: 'voxelise.components.bvh_ray' })
                    .addItem({ payload: 'ray-based', displayLocKey: 'voxelise.components.ray_based' })
                    .addItem({ payload: 'bvh-ray-plus-thickness', displayLocKey: 'voxelise.components.bvh_ray_plus_thickness' })
                    .addItem({ payload: 'conservative-surface', displayLocKey: 'voxelise.components.conservative_surface' })
                    .addItem({ payload: 'solid-fill', displayLocKey: 'voxelise.components.solid_fill' })
                    .addItem({ payload: 'hybrid-sat-ray', displayLocKey: 'voxelise.components.hybrid_sat_ray' })
                    .addItem({ payload: 'sdf-shell', displayLocKey: 'voxelise.components.sdf_shell' })
                    .addItem({ payload: 'supersample-grid', displayLocKey: 'voxelise.components.supersample_grid' })
                    .addItem({ payload: 'flood-solid', displayLocKey: 'voxelise.components.flood_solid' })
                    .addItem({ payload: 'heightmap-relief', displayLocKey: 'voxelise.components.heightmap_relief' })
                    .addItem({ payload: 'ncrb', displayLocKey: 'voxelise.components.ncrb' })
                    .addItem({ payload: 'slab-stair', displayLocKey: 'voxelise.components.slab_stair' })
                    .setDefaultValue('bvh-ray')
                    .setLabel('voxelise.components.algorithm')
                    .addValueChangedListener(() => {
                        this._appContext?.updateEstimatedVoxelDimensions(false);
                        this._updateVoxeliseControls(this._ui.voxelise.components.voxeliser.getEnabled());
                    })
                    .addEnabledChangedListener((isEnabled) => {
                        this._updateVoxeliseControls(isEnabled);
                    }),
                'surfaceRadius': new SliderComponent()
                    .setMin(0.5)
                    .setMax(2.0)
                    .setDefaultValue(0.75)
                    .setDecimals(2)
                    .setStep(0.05)
                    .setLabel('voxelise.components.surface_radius')
                    .setShouldObeyGroupEnables(false),
                'coverageThreshold': new SliderComponent()
                    .setMin(0.125)
                    .setMax(0.875)
                    .setDefaultValue(0.25)
                    .setDecimals(3)
                    .setStep(0.125)
                    .setLabel('voxelise.components.coverage_threshold')
                    .setShouldObeyGroupEnables(false),
                'ambientOcclusion': new CheckboxComponent()
                    .setCheckedText('voxelise.components.on_recommended')
                    .setUncheckedText('voxelise.components.off_faster')
                    .setDefaultValue(true)
                    .setLabel('voxelise.components.ambient_occlusion'),
                'multisampleColouring': new CheckboxComponent()
                    .setCheckedText('voxelise.components.on_recommended')
                    .setUncheckedText('voxelise.components.off_faster')
                    .setDefaultValue(true)
                    .setLabel('voxelise.components.multisampling'),
                'voxelOverlapRule': new ComboboxComponent<TVoxelOverlapRule>()
                    .addItem({
                        displayLocKey: 'voxelise.components.average_recommended',
                        payload: 'average',
                    })
                    .addItem({
                        displayLocKey: 'voxelise.components.dominant',
                        payload: 'dominant',
                    })
                    .addItem({
                        displayLocKey: 'voxelise.components.first',
                        payload: 'first',
                    })
                    .setLabel('voxelise.components.voxel_overlap'),
                'voxelMirror': new ComboboxComponent<TVoxelMirrorAxis>()
                    .addItem({ payload: 'none', displayLocKey: 'voxelise.components.mirror_none' })
                    .addItem({ payload: 'x', displayLocKey: 'voxelise.components.mirror_x' })
                    .addItem({ payload: 'z', displayLocKey: 'voxelise.components.mirror_z' })
                    .addItem({ payload: 'xz', displayLocKey: 'voxelise.components.mirror_xz' })
                    .setLabel('voxelise.components.voxel_mirror'),
                'addBasePlinth': new CheckboxComponent()
                    .setCheckedText('voxelise.components.plinth_on')
                    .setUncheckedText('voxelise.components.plinth_off')
                    .setDefaultValue(false)
                    .setLabel('voxelise.components.add_base_plinth')
                    .addValueChangedListener(() => {
                        this._updateVoxeliseControls(this._ui.voxelise.components.addBasePlinth.getEnabled());
                    })
                    .addEnabledChangedListener((isEnabled) => {
                        this._updateVoxeliseControls(isEnabled);
                    }),
                'plinthRadius': new SliderComponent()
                    .setMin(0)
                    .setMax(64)
                    .setDefaultValue(0)
                    .setDecimals(0)
                    .setStep(1)
                    .setLabel('voxelise.components.plinth_radius')
                    .setShouldObeyGroupEnables(false),
                'plinthThickness': new SliderComponent()
                    .setMin(1)
                    .setMax(12)
                    .setDefaultValue(2)
                    .setDecimals(0)
                    .setStep(1)
                    .setLabel('voxelise.components.plinth_thickness')
                    .setShouldObeyGroupEnables(false),
                'plinthEmbed': new SliderComponent()
                    .setMin(0)
                    .setMax(24)
                    .setDefaultValue(0)
                    .setDecimals(0)
                    .setStep(1)
                    .setLabel('voxelise.components.plinth_embed')
                    .setShouldObeyGroupEnables(false),
                'hollow': new CheckboxComponent()
                    .setCheckedText('voxelise.components.hollow_on')
                    .setUncheckedText('voxelise.components.hollow_off')
                    .setDefaultValue(false)
                    .setLabel('voxelise.components.hollow')
                    .addValueChangedListener(() => {
                        this._updateVoxeliseControls(this._ui.voxelise.components.hollow.getEnabled());
                    })
                    .addEnabledChangedListener((isEnabled) => {
                        this._updateVoxeliseControls(isEnabled);
                    }),
                'wallThickness': new SliderComponent()
                    .setMin(1)
                    .setMax(4)
                    .setDefaultValue(1)
                    .setDecimals(0)
                    .setStep(1)
                    .setLabel('voxelise.components.wall_thickness')
                    .setShouldObeyGroupEnables(false),
                'removeFloatingIslands': new CheckboxComponent()
                    .setCheckedText('voxelise.components.islands_on')
                    .setUncheckedText('voxelise.components.islands_off')
                    .setDefaultValue(false)
                    .setLabel('voxelise.components.remove_floating_islands')
                    .addValueChangedListener(() => {
                        this._updateVoxeliseControls(this._ui.voxelise.components.removeFloatingIslands.getEnabled());
                    })
                    .addEnabledChangedListener((isEnabled) => {
                        this._updateVoxeliseControls(isEnabled);
                    }),
                'minIslandSize': new SliderComponent()
                    .setMin(2)
                    .setMax(64)
                    .setDefaultValue(4)
                    .setDecimals(0)
                    .setStep(1)
                    .setLabel('voxelise.components.min_island_size')
                    .setShouldObeyGroupEnables(false),
                'placeholder': new PlaceholderComponent()
                    .setPlaceholderText('misc.advanced_settings'),
            },
            componentOrder: [
                'voxeliser',
                'constraintAxis',
                'size',
                'dimensionsReadout',
                'surfaceRadius',
                'coverageThreshold',
                'hollow',
                'wallThickness',
                'removeFloatingIslands',
                'minIslandSize',
                'voxelMirror',
                'addBasePlinth',
                'plinthRadius',
                'plinthThickness',
                'plinthEmbed',
                'placeholder',
                'ambientOcclusion',
                'multisampleColouring',
                'voxelOverlapRule',
            ],
            execButton: new ButtonComponent()
                .setOnClick(() => {
                    this._appContext?.do(EAction.Voxelise);
                })
                .setLabel(LOC('voxelise.button')),
        },
        'voxelPost': {
            id: 'voxelPost',
            label: LOC('voxel_post.heading'),
            components: {
                'rotation': new VectorComponent()
                    .setLabel('voxel_post.components.rotation')
                    .setShowFlag(true, {
                        defaultValue: false,
                        tooltipKey: 'voxel_post.components.rotation_gizmo_tooltip',
                        labelKey: 'voxel_post.components.rotation_gizmo_label',
                    })
                    .addFlagChangedListener((checked) => {
                        Renderer.Get.setRotationGizmoEnabled(checked);
                    })
                    .addValueChangedListener((newRotation) => {
                        Renderer.Get.setVoxelPreviewRotation(newRotation);
                    })
                    .setOnMouseEnterExit((state, component) => {
                        if (state === 'exit') {
                            Renderer.Get.clearAxisToHighlight();
                        } else {
                            Renderer.Get.setAxisToHighlight(component);
                        }
                    }),
                'algorithm': new RotationAlgorithmComponent()
                    .setLabel('voxel_post.components.algorithm'),
            },
            componentOrder: ['rotation', 'algorithm'],
            execButton: new ButtonComponent()
                .setOnClick(() => {
                    this._appContext?.do(EAction.VoxelPost);
                })
                .setLabel(LOC('voxel_post.button')),
        },
        'assign': {
            id: 'assign',
            label: LOC('assign.heading'),
            components: {
                'textureAtlas': new ComboboxComponent<string>()
                    .addItem({ displayLocKey: 'assign.components.vanilla', payload: 'mc-26.4.1' })
                    .addItem({ displayLocKey: 'assign.components.vanilla_26_3', payload: 'mc-26.3' })
                    .setLabel('assign.components.texture_atlas')
                    .setShouldObeyGroupEnables(false),
                'blockPalette': new PaletteComponent()
                    .setLabel('assign.components.block_palette'),
                'dichromeMonochromeMode': new CheckboxComponent()
                    .setCheckedText('misc.on')
                    .setUncheckedText('misc.off')
                    .setDefaultValue(false)
                    .setLabel('assign.components.dichrome_monochrome_mode')
                    .addValueChangedListener(() => {
                        const components = this._ui.assign.components;
                        this._updateBlockSelectionControls(
                            components.blockSelectionAlgorithm.getValue(),
                            components.blockSelectionAlgorithm.getEnabled(),
                        );
                        this._scheduleAutoAssignIfActive();
                    }),
                'dichromeMonoBlocks': new DichromeMonochromeBlocksComponent()
                    .setLabel('assign.components.dichrome_mono_blocks')
                    .addValueChangedListener(() => {
                        this._scheduleAutoAssignIfActive();
                    }),
                'dichromePalette': new DichromePaletteComponent()
                    .setLabel('assign.components.dichrome_palette')
                    .addValueChangedListener((newBlocks: string[]) => {
                        this._ui.assign.components.dichromeToneBias.setBlocks(newBlocks);
                    }),
                'dichromeToneBias': new RadialToneDistributionComponent()
                    .setLabel('assign.components.dichrome_tone_bias')
                    .setShouldObeyGroupEnables(false)
                    .addValueChangedListener(() => {
                        this._scheduleAutoAssignIfActive();
                    }),
                'dichromeThresholdMode': new ComboboxComponent<TDichromeThresholdMode>()
                    .addItem({ payload: 'auto-otsu', displayLocKey: 'assign.components.threshold_auto_otsu' })
                    .addItem({ payload: 'auto-quantile', displayLocKey: 'assign.components.threshold_auto_quantile' })
                    .addItem({ payload: 'uniform', displayLocKey: 'assign.components.threshold_uniform' })
                    .setDefaultValue('auto-otsu')
                    .setLabel('assign.components.threshold_mode_label')
                    .setShouldObeyGroupEnables(false)
                    .addValueChangedListener(() => {
                        this._scheduleAutoAssignIfActive();
                    }),
                'blockSelectionAlgorithm': new ComboboxComponent<TBlockSelectionAlgorithm>()
                    .addItem({ payload: 'ciede2000', displayLocKey: 'assign.components.ciede2000' })
                    .addItem({ payload: 'nearest-color', displayLocKey: 'assign.components.nearest_color' })
                    .addItem({ payload: 'color-chart-match', displayLocKey: 'assign.components.color_chart_match' })
                    .addItem({ payload: 'hue-preserve', displayLocKey: 'assign.components.hue_preserve' })
                    .addItem({ payload: 'texture-smooth', displayLocKey: 'assign.components.texture_smooth' })
                    .addItem({ payload: 'edge-contour', displayLocKey: 'assign.components.edge_contour' })
                    .addItem({ payload: 'spatial-coherent', displayLocKey: 'assign.components.spatial_coherent' })
                    .addItem({ payload: 'palette-quantized', displayLocKey: 'assign.components.palette_quantized' })
                    .addItem({ payload: 'character-statue', displayLocKey: 'assign.components.character_statue' })
                    .addItem({ payload: 'dichrome', displayLocKey: 'assign.components.dichrome' })
                    .addItem({ payload: 'monochrome', displayLocKey: 'assign.components.monochrome_algo' })
                    .addItem({ payload: 'dichrome-dither', displayLocKey: 'assign.components.dichrome_dither' })
                    .addItem({ payload: 'polychrome', displayLocKey: 'assign.components.polychrome' })
                    .addItem({ payload: 'slab-stair', displayLocKey: 'assign.components.slab_stair' })
                    .setDefaultValue('ciede2000')
                    .setLabel('assign.components.block_selection_algorithm')
                    .addValueChangedListener((newValue: TBlockSelectionAlgorithm) => {
                        this._updateBlockSelectionControls(
                            newValue,
                            this._ui.assign.components.blockSelectionAlgorithm.getEnabled(),
                        );
                    })
                    .addEnabledChangedListener((isEnabled: boolean) => {
                        const styleActive = this._ui.assign.components.colourStyle.getValue() !== 'none';
                        this._ui.assign.components.colourStyleStrength.setEnabled(isEnabled && styleActive, false);
                    }),
                'colourStyle': new ComboboxComponent<TColourStyle>()
                    .addItem({ payload: 'none', displayLocKey: 'assign.components.style_none' })
                    .addItem({ payload: 'vibrant', displayLocKey: 'assign.components.style_vibrant' })
                    .addItem({ payload: 'pastel', displayLocKey: 'assign.components.style_pastel' })
                    .addItem({ payload: 'cel-shaded', displayLocKey: 'assign.components.style_cel_shaded' })
                    .addItem({ payload: 'warm-vintage', displayLocKey: 'assign.components.style_warm_vintage' })
                    .addItem({ payload: 'cool-noir', displayLocKey: 'assign.components.style_cool_noir' })
                    .addItem({ payload: 'sepia', displayLocKey: 'assign.components.style_sepia' })
                    .addItem({ payload: 'cyberpunk', displayLocKey: 'assign.components.style_cyberpunk' })
                    .setLabel('assign.components.colour_style')
                    .addValueChangedListener(() => {
                        const components = this._ui.assign.components;
                        this._updateBlockSelectionControls(
                            components.blockSelectionAlgorithm.getValue(),
                            components.blockSelectionAlgorithm.getEnabled(),
                        );
                    })
                    .addEnabledChangedListener((isEnabled: boolean) => {
                        const styleActive = this._ui.assign.components.colourStyle.getValue() !== 'none';
                        this._ui.assign.components.colourStyleStrength.setEnabled(isEnabled && styleActive, false);
                    }),
                'colourStyleStrength': new SliderComponent()
                    .setMin(0.25)
                    .setMax(1.0)
                    .setDefaultValue(0.8)
                    .setDecimals(2)
                    .setStep(0.05)
                    .setLabel('assign.components.colour_style_strength')
                    .setShouldObeyGroupEnables(false),
                'materialFilter': new ComboboxComponent<TMaterialFilter>()
                    .addItem({ payload: 'all', displayLocKey: 'assign.components.material_all' })
                    .addItem({ payload: 'smooth-only', displayLocKey: 'assign.components.material_smooth_only' })
                    .addItem({ payload: 'architectural', displayLocKey: 'assign.components.material_architectural' })
                    .addItem({ payload: 'no-translucent', displayLocKey: 'assign.components.material_no_translucent' })
                    .addItem({ payload: 'organic-nature', displayLocKey: 'assign.components.material_organic_nature' })
                    .setLabel('assign.components.material_filter')
                    .setShouldObeyGroupEnables(false),
                'dithering': new ComboboxComponent<TDithering>()
                    .addItems([{
                        displayLocKey: 'assign.components.ordered',
                        payload: 'ordered',
                    },
                    {
                        displayLocKey: 'assign.components.error_diffusion',
                        payload: 'error-diffusion',
                    },
                    {
                        displayLocKey: 'assign.components.atkinson',
                        payload: 'atkinson',
                    },
                    {
                        displayLocKey: 'assign.components.random',
                        payload: 'random',
                    },
                    {
                        displayLocKey: 'assign.components.off',
                        payload: 'off',
                    }])
                    .setLabel('assign.components.dithering')
                    .addEnabledChangedListener((isEnabled) => {
                        this._ui.assign.components.ditheringMagnitude.setEnabled(isEnabled && this._ui.assign.components.dithering.getValue() !== 'off', false);
                    })
                    .addValueChangedListener(() => {
                        const components = this._ui.assign.components;
                        this._updateBlockSelectionControls(
                            components.blockSelectionAlgorithm.getValue(),
                            components.blockSelectionAlgorithm.getEnabled(),
                        );
                    })
                    .setShouldObeyGroupEnables(false),
                'ditheringMagnitude': new SliderComponent()
                    .setMin(1)
                    .setMax(64)
                    .setDefaultValue(32)
                    .setDecimals(0)
                    .setStep(1)
                    .setLabel('assign.components.dithering_magnitude')
                    .setShouldObeyGroupEnables(false),
                'blockFilter': new CheckboxComponent()
                    .setCheckedText('misc.on')
                    .setUncheckedText('misc.off')
                    .setDefaultValue(false)
                    .setLabel('assign.components.block_filter')
                    .addValueChangedListener(() => {
                        const components = this._ui.assign.components;
                        this._updateBlockSelectionControls(
                            components.blockSelectionAlgorithm.getValue(),
                            components.blockSelectionAlgorithm.getEnabled(),
                        );
                    })
                    .addEnabledChangedListener((isEnabled) => {
                        const value = this._ui.assign.components.blockFilter.getValue();
                        this._ui.assign.components.blockFilterThreshold.setEnabled(value && isEnabled, false);
                    }),
                'blockFilterThreshold': new SliderComponent()
                    .setMin(1)
                    .setMax(120)
                    .setDefaultValue(15)
                    .setDecimals(0)
                    .setStep(1)
                    .setLabel('assign.components.block_filter_threshold')
                    .setShouldObeyGroupEnables(false),
                'fallable': new ComboboxComponent<FallableBehaviour>()
                    .addItems([{
                        displayLocKey: 'assign.components.replace_falling',
                        payload: 'replace-falling',
                    },
                    {
                        displayLocKey: 'assign.components.replace_fallable',
                        payload: 'replace-fallable',
                    },
                    {
                        displayLocKey: 'assign.components.do_nothing',
                        payload: 'do-nothing',
                    }])
                    .setLabel('assign.components.fallable_blocks'),
                'colourAccuracy': new SliderComponent()
                    .setMin(1)
                    .setMax(8)
                    .setDefaultValue(7)
                    .setDecimals(1)
                    .setStep(0.1)
                    .setLabel('assign.components.colour_accuracy')
                    .setShouldObeyGroupEnables(false),
                'contextualAveraging': new CheckboxComponent()
                    .setCheckedText('voxelise.components.on_recommended')
                    .setUncheckedText('voxelise.components.off_faster')
                    .setDefaultValue(true)
                    .setLabel('assign.components.smart_averaging')
                    .setShouldObeyGroupEnables(false),
                'errorWeight': new SliderComponent()
                    .setMin(0.0)
                    .setMax(2.0)
                    .setDefaultValue(0.2)
                    .setDecimals(2)
                    .setStep(0.01)
                    .setLabel('assign.components.smoothness')
                    .setShouldObeyGroupEnables(false),
                'brightnessOffset': new SliderComponent()
                    .setMin(-50)
                    .setMax(50)
                    .setDefaultValue(0)
                    .setDecimals(0)
                    .setStep(5)
                    .setLabel('assign.components.brightness_offset')
                    .setShouldObeyGroupEnables(false)
                    .addValueChangedListener((newValue: number) => {
                        (this._ui.assign.components.dichromeToneBias as RadialToneDistributionComponent).syncFloatingBrightness(newValue);
                        this._scheduleAutoAssignIfActive();
                    }),
                'saturationOffset': new SliderComponent()
                    .setMin(-50)
                    .setMax(50)
                    .setDefaultValue(0)
                    .setDecimals(0)
                    .setStep(5)
                    .setLabel('assign.components.saturation_offset')
                    .setShouldObeyGroupEnables(false),
                'contrastOffset': new SliderComponent()
                    .setMin(-40)
                    .setMax(40)
                    .setDefaultValue(0)
                    .setDecimals(0)
                    .setStep(5)
                    .setLabel('assign.components.contrast_offset')
                    .setShouldObeyGroupEnables(false)
                    .addValueChangedListener((newValue: number) => {
                        (this._ui.assign.components.dichromeToneBias as RadialToneDistributionComponent).syncFloatingContrast(newValue);
                        this._scheduleAutoAssignIfActive();
                    }),
                'temperatureOffset': new SliderComponent()
                    .setMin(-40)
                    .setMax(40)
                    .setDefaultValue(0)
                    .setDecimals(0)
                    .setStep(5)
                    .setLabel('assign.components.temperature_offset')
                    .setShouldObeyGroupEnables(false),
                'maxBlockTypes': new SliderComponent()
                    .setMin(0)
                    .setMax(32)
                    .setDefaultValue(0)
                    .setDecimals(0)
                    .setStep(1)
                    .setLabel('assign.components.max_block_types')
                    .setShouldObeyGroupEnables(false),
                'calculateLighting': new CheckboxComponent()
                    .setCheckedText('misc.on')
                    .setUncheckedText('misc.off')
                    .setDefaultValue(false)
                    .setLabel('assign.components.calculate_lighting')
                    .addValueChangedListener(() => {
                        const algorithm = this._ui.assign.components.blockSelectionAlgorithm.getValue();
                        const isEnabled = this._ui.assign.components.blockSelectionAlgorithm.getEnabled();
                        this._updateBlockSelectionControls(algorithm, isEnabled);
                    })
                    .addEnabledChangedListener(() => {
                        const algorithm = this._ui.assign.components.blockSelectionAlgorithm.getValue();
                        const isEnabled = this._ui.assign.components.blockSelectionAlgorithm.getEnabled();
                        this._updateBlockSelectionControls(algorithm, isEnabled);
                    }),
                'lightThreshold': new SliderComponent()
                    .setMin(0)
                    .setMax(14)
                    .setDefaultValue(1)
                    .setDecimals(0)
                    .setStep(1)
                    .setLabel('assign.components.light_threshold')
                    .setShouldObeyGroupEnables(false),
                'lightingPlacement': new ComboboxComponent<TLightingPlacement>()
                    .addItems([
                        {
                            displayLocKey: 'assign.components.lighting_placement_ordered',
                            payload: 'ordered',
                        },
                        {
                            displayLocKey: 'assign.components.lighting_placement_random',
                            payload: 'random',
                        },
                    ])
                    .setDefaultValue('ordered')
                    .setLabel('assign.components.lighting_placement')
                    .setShouldObeyGroupEnables(false),
                'lightingScope': new ComboboxComponent<TLightingScope>()
                    .addItems([
                        {
                            displayLocKey: 'assign.components.lighting_scope_darkness',
                            payload: 'darkness',
                        },
                        {
                            displayLocKey: 'assign.components.lighting_scope_all_surface',
                            payload: 'all_surface',
                        },
                    ])
                    .setDefaultValue('darkness')
                    .setLabel('assign.components.lighting_scope')
                    .setShouldObeyGroupEnables(false),
                'lightingLightBlock': new ComboboxComponent<string>()
                    .setMaxVisibleItems(10)
                    .addItems([
                        {
                            displayText: 'Auto (minecraft:glowstone)',
                            payload: 'auto',
                        },
                        {
                            displayText: 'minecraft:torch',
                            payload: 'minecraft:torch',
                        },
                        ...PALETTE_ALL_RELEASE.map((blockName) => ({
                            displayText: blockName,
                            payload: blockName,
                        })),
                    ])
                    .setDefaultValue('auto')
                    .setLabel('assign.components.lighting_light_block')
                    .setShouldObeyGroupEnables(false),
                'placeholder': new PlaceholderComponent()
                    .setPlaceholderText('misc.advanced_settings'),
            },
            componentOrder: [
                'blockSelectionAlgorithm',
                'dichromeThresholdMode',
                'dichromeMonoBlocks',
                'blockPalette',
                'dichromePalette',
                'dichromeToneBias',
                'colourStyle',
                'colourStyleStrength',
                'materialFilter',
                'dithering',
                'blockFilter',
                'blockFilterThreshold',
                'placeholder',
                'textureAtlas',
                'ditheringMagnitude',
                'fallable',
                'colourAccuracy',
                'contextualAveraging',
                'errorWeight',
                'brightnessOffset',
                'saturationOffset',
                'contrastOffset',
                'temperatureOffset',
                'maxBlockTypes',
                'calculateLighting',
                'lightThreshold',
                'lightingPlacement',
                'lightingScope',
                'lightingLightBlock',
            ],
            execButton: new ButtonComponent()
                .setOnClick(() => {
                    this._appContext?.do(EAction.Assign);
                })
                .setLabel(LOC('assign.button')),
        },
        'preview': {
            id: 'preview',
            label: LOC('preview.heading'),
            components: {
                'blockList': new PreviewComponent(),
            },
            componentOrder: ['blockList'],
        },
        'export': {
            id: 'export',
            label: LOC('export.heading'),
            components: {
                'structureName': new TextInputComponent('', '', 64)
                    .setLabel('export.components.structure_name')
                    .setPlaceholder(LOC('export.components.structure_name_placeholder'))
                    .addValueChangedListener((val) => {
                        (this._ui.preview.components.blockList as PreviewComponent).setStructureName(val);
                    }),
                'export': new ComboboxComponent<TExporters>()
                    .addItems([
                        {
                            displayLocKey: 'export.components.litematic',
                            payload: 'litematic',
                        },
                        {
                            displayLocKey: 'export.components.schematic',
                            payload: 'schematic',
                        },
                        /*
                        {
                            displayText: 'Wavefront OBJ (.obj)',
                            payload: 'obj',
                        },
                        */
                        {
                            displayLocKey: 'export.components.sponge_schematic',
                            payload: 'schem',
                        },
                        {
                            displayLocKey: 'export.components.structure_blocks',
                            payload: 'nbt',
                        },
                        {
                            displayLocKey: 'export.components.indexed_json',
                            payload: 'indexed_json',
                        },
                        {
                            displayLocKey: 'export.components.uncompressed_json',
                            payload: 'uncompressed_json',
                        },
                    ])
                    .setLabel('export.components.exporter'),
                'minecraftVersion': new ComboboxComponent<'26.4.1' | '26.3'>()
                    .addItems([
                        {
                            displayLocKey: 'export.components.mc_26_4_1',
                            payload: '26.4.1',
                        },
                        {
                            displayLocKey: 'export.components.mc_26_3',
                            payload: '26.3',
                        },
                    ])
                    .setLabel('export.components.minecraft_version'),
            },
            componentOrder: ['structureName', 'minecraftVersion', 'export'],
            execButton: new ButtonComponent()
                .setLabel(LOC('export.button'))
                .setOnClick(() => {
                    this._appContext?.do(EAction.Export);
                }),
        },
    };

    private _toolbarLeft = {
        groups: {
            'viewmode': {
                components: {
                    'mesh': new ToolbarItemComponent({ id: 'mesh', iconSVG: AppIcons.MESH })
                        .onClick(() => {
                            this.clearPreviewSelection();
                            Renderer.Get.setModelToUse(MeshType.TriangleMesh);
                        })
                        .isActive(() => {
                            return Renderer.Get.getActiveMeshType() === MeshType.TriangleMesh;
                        })
                        .isEnabled(() => {
                            return Boolean(this._appContext?.hasImportedMesh()) &&
                                Renderer.Get.getModelsAvailable() >= MeshType.TriangleMesh;
                        })
                        .setTooltip('toolbar.view_mesh', 'right'),
                    'voxelMesh': new ToolbarItemComponent({ id: 'voxelMesh', iconSVG: AppIcons.VOXEL })
                        .onClick(() => {
                            this.clearPreviewSelection();
                            Renderer.Get.setModelToUse(MeshType.VoxelMesh);
                        })
                        .isActive(() => {
                            return Renderer.Get.getActiveMeshType() === MeshType.VoxelMesh;
                        })
                        .isEnabled(() => {
                            return Renderer.Get.getModelsAvailable() >= MeshType.VoxelMesh;
                        })
                        .setTooltip('toolbar.view_voxel_mesh', 'right'),
                    'blockMesh': new ToolbarItemComponent({ id: 'blockMesh', iconSVG: AppIcons.BLOCK })
                        .onClick(() => {
                            Renderer.Get.setModelToUse(MeshType.BlockMesh);
                        })
                        .isActive(() => {
                            return Renderer.Get.getActiveMeshType() === MeshType.BlockMesh;
                        })
                        .isEnabled(() => {
                            return Renderer.Get.getModelsAvailable() >= MeshType.BlockMesh;
                        })
                        .setTooltip('toolbar.view_block_mesh', 'right'),
                    'colorChart': new ToolbarItemComponent({ id: 'colorChart', iconSVG: AppIcons.COLOUR_SWATCH })
                        .onClick(() => {
                            Renderer.Get.toggleColorChart();
                            if (!Renderer.Get.isColorChartEnabled()) {
                                this._hideColorChartInspector();
                            }
                            this._syncMonochromeToolbarState(true);
                        })
                        .isActive(() => {
                            return Renderer.Get.isColorChartEnabled();
                        })
                        .isEnabled(() => {
                            return Renderer.Get.getModelsAvailable() >= MeshType.BlockMesh;
                        })
                        .setTooltip('toolbar.color_chart', 'right'),
                },
                componentOrder: ['mesh', 'voxelMesh', 'blockMesh', 'colorChart'],
            },
            'debug': {
                components: {
                    'grid': new ToolbarItemComponent({ id: 'grid', iconSVG: AppIcons.GRID })
                        .onClick(() => {
                            Renderer.Get.toggleIsGridEnabled();
                        })
                        .isActive(() => {
                            return ArcballCamera.Get.isCharacterMode() || Renderer.Get.isGridEnabled();
                        })
                        .isEnabled(() => {
                            return !ArcballCamera.Get.isCharacterMode();
                        })
                        .setTooltip('toolbar.toggle_grid', 'bottom'),
                    'axes': new ToolbarItemComponent({ id: 'axes', iconSVG: AppIcons.AXES })
                        .onClick(() => {
                            Renderer.Get.toggleIsAxesEnabled();
                        })
                        .isActive(() => {
                            return Renderer.Get.isAxesEnabled();
                        })
                        .setTooltip('toolbar.toggle_axes', 'bottom'),
                    'night-vision': new ToolbarItemComponent({ id: 'night', iconSVG: AppIcons.BULB })
                        .onClick(() => {
                            Renderer.Get.toggleIsNightVisionEnabled();
                        })
                        .isActive(() => {
                            return Renderer.Get.isNightVisionEnabled();
                        })
                        .isEnabled(() => {
                            return Renderer.Get.canToggleNightVision();
                        })
                        .setTooltip('toolbar.toggle_night_vision', 'bottom'),
                },
                componentOrder: ['grid', 'axes', 'night-vision'],
            },
            'sliceHeight': {
                components: {
                    'slice': new ToolbarItemComponent({ id: 'slice', iconSVG: AppIcons.SLICE })
                        .onClick(() => {
                            Renderer.Get.toggleSliceViewerEnabled();
                            this._syncSliceReadout(true);
                        })
                        .isEnabled(() => {
                            return Renderer.Get.getActiveMeshType() === MeshType.BlockMesh;
                        })
                        .isActive(() => {
                            return Renderer.Get.isSliceViewerEnabled();
                        })
                        .setTooltip('toolbar.toggle_slice_viewer', 'bottom'),
                    'plus': new ToolbarItemComponent({ id: 'plus', iconSVG: AppIcons.PLUS })
                        .onClick(() => {
                            Renderer.Get.incrementSliceHeight();
                            this._syncSliceReadout(true);
                        })
                        .isEnabled(() => {
                            return Renderer.Get.isSliceViewerEnabled() &&
                                Renderer.Get.canIncrementSliceHeight();
                        })
                        .setTooltip('toolbar.increment_slice', 'bottom'),
                    'minus': new ToolbarItemComponent({ id: 'minus', iconSVG: AppIcons.MINUS })
                        .onClick(() => {
                            Renderer.Get.decrementSliceHeight();
                            this._syncSliceReadout(true);
                        })
                        .isEnabled(() => {
                            return Renderer.Get.isSliceViewerEnabled() &&
                                Renderer.Get.canDecrementSliceHeight();
                        })
                        .setTooltip('toolbar.decrement_slice', 'bottom'),
                },
                componentOrder: ['slice', 'plus', 'minus'],
            },
        },
        groupsOrder: ['viewmode', 'debug', 'sliceHeight'],
    };

    private _toolbarRight = {
        groups: {
            'zoom': {
                components: {
                    'zoomOut': new ToolbarItemComponent({ id: 'zout', iconSVG: AppIcons.MINUS })
                        .onClick(() => {
                            ArcballCamera.Get.onZoomOut();
                        })
                        .setTooltip('toolbar.zoom_out', 'bottom'),
                    'zoomIn': new ToolbarItemComponent({ id: 'zin', iconSVG: AppIcons.PLUS })
                        .onClick(() => {
                            ArcballCamera.Get.onZoomIn();
                        })
                        .setTooltip('toolbar.zoom_in', 'bottom'),
                    'reset': new ToolbarItemComponent({ id: 'reset', iconSVG: AppIcons.CENTRE })
                        .onClick(() => {
                            ArcballCamera.Get.reset();
                        })
                        .setTooltip('toolbar.reset_camera', 'bottom'),
                    'cameraSettings': new ToolbarItemComponent({ id: 'camera-settings-btn', iconSVG: AppIcons.CAMERA_SETTINGS })
                        .onClick(() => {
                            this._toggleCameraSettings();
                        })
                        .isActive(() => {
                            return this._isCameraSettingsOpen;
                        })
                        .setTooltip('toolbar.camera_settings', 'left'),
                },
                componentOrder: ['zoomOut', 'zoomIn', 'reset', 'cameraSettings'],
            },
            'camera': {
                components: {
                    'perspective': new ToolbarItemComponent({ id: 'pers', iconSVG: AppIcons.PERSPECTIVE })
                        .onClick(() => {
                            ArcballCamera.Get.setCameraMode('perspective');
                        })
                        .isActive(() => {
                            return ArcballCamera.Get.isPerspective();
                        })
                        .setTooltip('toolbar.perspective_camera', 'bottom'),
                    'orthographic': new ToolbarItemComponent({ id: 'orth', iconSVG: AppIcons.ORTHOGRAPHIC })
                        .onClick(() => {
                            ArcballCamera.Get.setCameraMode('orthographic');
                        })
                        .isActive(() => {
                            return ArcballCamera.Get.isOrthographic();
                        })
                        .isEnabled(() => {
                            return !ArcballCamera.Get.isCharacterMode();
                        })
                        .isVisible(() => {
                            return !ArcballCamera.Get.isCharacterMode();
                        })
                        .setTooltip('toolbar.orthographic_camera', 'bottom'),
                    'character': new ToolbarItemComponent({ id: 'charcam', iconSVG: AppIcons.CHARACTER_CAMERA })
                        .onClick(() => {
                            const nextMode = ArcballCamera.Get.toggleControlMode();
                            if (nextMode === 'character') {
                                ArcballCamera.Get.requestCharacterPointerLock();
                            } else {
                                ArcballCamera.Get.exitCharacterPointerLock();
                            }
                        })
                        .isActive(() => {
                            return ArcballCamera.Get.isCharacterMode();
                        })
                        .setTooltip('toolbar.character_camera', 'bottom'),
                },
                componentOrder: ['perspective', 'orthographic', 'character'],
            },
            'preview': {
                components: {
                    'previewPanel': new ToolbarItemComponent({ id: 'preview-panel-btn', iconSVG: AppIcons.IMAGE })
                        .onClick(() => {
                            this._togglePreviewPanel('blocks');
                        })
                        .isActive(() => {
                            const comp = this._ui.preview.components.blockList as PreviewComponent;
                            return this._isPreviewPanelOpen && comp.getActiveTab() === 'blocks';
                        })
                        .isEnabled(() => {
                            return this._isPreviewAvailable;
                        })
                        .setTooltip('toolbar.toggle_preview_panel', 'bottom'),
                    'buildPlanner': new ToolbarItemComponent({ id: 'build-planner-btn', iconSVG: AppIcons.BUILD_PLAN })
                        .onClick(() => {
                            this._togglePreviewPanel('planner');
                        })
                        .isActive(() => {
                            const comp = this._ui.preview.components.blockList as PreviewComponent;
                            return this._isPreviewPanelOpen && comp.getActiveTab() === 'planner';
                        })
                        .isEnabled(() => {
                            return this._isPreviewAvailable;
                        })
                        .setTooltip('toolbar.toggle_build_planner', 'bottom'),
                    'blockInteraction': new ToolbarItemComponent({ id: 'block-interaction-btn', iconSVG: AppIcons.INTERACTION })
                        .onClick(() => {
                            InteractionManager.Get.toggleEnabled();
                        })
                        .isActive(() => {
                            return InteractionManager.Get.isEnabled();
                        })
                        .isEnabled(() => {
                            return Renderer.Get.getActiveMeshType() !== MeshType.None;
                        })
                        .setTooltip('toolbar.toggle_block_interaction', 'left'),
                },
                componentOrder: ['previewPanel', 'buildPlanner', 'blockInteraction'],
            },
        },
        groupsOrder: ['camera', 'preview', 'zoom'],
    };

    private _uiDull: { [key: string]: Group } = this._ui;
    private _toolbarLeftDull: { [key: string]: ToolbarGroup } = this._toolbarLeft.groups;
    private _toolbarRightDull: { [key: string]: ToolbarGroup } = this._toolbarRight.groups;

    private _isCameraSettingsOpen = false;
    private _cameraSettingsPos: { x: number, y: number } | null = null;
    private _previewPanelPos: { x: number, y: number } | null = null;
    private _isPreviewAvailable = false;
    private _isPreviewPanelOpen = false;
    private _isMonochromePanelOpen = false;
    private _monochromePanelPos: { x: number, y: number } | null = null;
    private _lastMonoSyncKey = '';
    private _monoSaveSourceId: TMonochromePatternId | null = null;
    private _monoCustomEditorOpen = false;
    private _monoCustomGridSize = 8;
    private _monoCustomGrid: number[] = generatePresetCustomGrid('bayer', 8);
    private _monoCustomBrushByte = 200;
    private _monoCustomTilePx = 18;
    private _monoCustomNearest = true;
    private _colorChartInspectorPos: { x: number, y: number } | null = null;
    private _lastColorChartInspectKey: { gridPos: [number, number, number]; clientPos?: { x: number; y: number } } | null = null;
    private _editingLightId: string | null = null;
    private _lightModalPos: { x: number, y: number } | null = null;
    private _isDelightModalOpen = false;
    private _delightModalPos: { x: number, y: number } | null = null;
    private _lastLightingSyncKey = '';
    private _unscaledScrollTop = 0;
    private _isScalingSidebar = false;
    private _autoAssignEnabled = false;
    private _autoAssignRunning = false;
    private _isUpdatingBlockSelectionControls = false;
    private _savedNonSlabStairAlgorithm?: TBlockSelectionAlgorithm;
    private _isDelightBusy = false;
    private _morphStack: IMorphModifierStep[] = [];
    private _morphSeqCounter = 1;
    private _autoAssignScheduler!: IAutoAssignScheduler;
    private _activeSidebarSections = new Set<TSidebarSectionId>();
    private _heldMoveKeys = new Set<string>();
    private _lastSpaceDownMs = 0;
    private _pendingToggleFlight = false;

    private _toggleCameraSettings() {
        const opening = !this._isCameraSettingsOpen;
        if (opening) {
            this._setPreviewPanelOpen(false);
        }
        this._isCameraSettingsOpen = opening;
        const panel = document.getElementById('camera-settings-popover');
        if (panel) {
            panel.classList.toggle('hide', !this._isCameraSettingsOpen);
            if (this._isCameraSettingsOpen) {
                if (this._cameraSettingsPos) {
                    panel.style.left = `${this._cameraSettingsPos.x}px`;
                    panel.style.top = `${this._cameraSettingsPos.y}px`;
                    panel.style.right = 'auto';
                } else {
                    this._positionCameraSettingsDefault(panel);
                }
            }
        }
        const toolbarItem = this._toolbarRight.groups.zoom.components.cameraSettings;
        if (toolbarItem) {
            toolbarItem.setActive(this._isCameraSettingsOpen);
        }
        ExperimentalModeManager.Get.syncCameraUI();
    }

    public isExperimentalMode(): boolean {
        return ExperimentalModeManager.Get.isActive();
    }

    public enterExperimentalMode(): void {
        if (ExperimentalModeManager.Get.isActive()) {
            return;
        }
        this._setPreviewPanelOpen(false);
        this._setMonochromePanelOpen(false);
        this._hideColorChartInspector();
        this._closeLightSettingsModal();
        if (this._isCameraSettingsOpen) {
            this._isCameraSettingsOpen = false;
            document.getElementById('camera-settings-popover')?.classList.add('hide');
            this._toolbarRight.groups.zoom.components.cameraSettings?.setActive(false);
        }
        ExperimentalModeManager.Get.enter();
    }

    public exitExperimentalMode(): void {
        if (!ExperimentalModeManager.Get.isActive()) {
            return;
        }
        if (this._isCameraSettingsOpen) {
            this._isCameraSettingsOpen = false;
            document.getElementById('camera-settings-popover')?.classList.add('hide');
            this._toolbarRight.groups.zoom.components.cameraSettings?.setActive(false);
        }
        const hadRendererOverride = ExperimentalModeManager.Get.didModifyRenderer();
        ExperimentalModeManager.Get.exit();
        if (hadRendererOverride) {
            void this._appContext?.restoreRendererState();
        }
    }

    private _togglePreviewPanel(preferredTab?: 'blocks' | 'planner') {
        if (!this._isPreviewAvailable) {
            return;
        }

        const previewComp = this._ui.preview.components.blockList as PreviewComponent;
        if (preferredTab && this._isPreviewPanelOpen && previewComp.getActiveTab() !== preferredTab) {
            previewComp.setActiveTab(preferredTab);
            this._syncPreviewPanelToolbarState();
            return;
        }

        if (preferredTab && !this._isPreviewPanelOpen) {
            previewComp.setActiveTab(preferredTab);
        }

        const shouldOpen = !this._isPreviewPanelOpen;
        if (shouldOpen) {
            if (this._isCameraSettingsOpen) {
                this._toggleCameraSettings();
            }
        }
        this._setPreviewPanelOpen(shouldOpen);
    }

    private _syncPreviewPanelToolbarState() {
        const previewComp = this._ui.preview.components.blockList as PreviewComponent;
        const activeTab = previewComp.getActiveTab();
        const isPlanner = activeTab === 'planner';

        const panel = document.getElementById('preview-panel-popover');
        if (panel) {
            panel.classList.toggle('is-planner-tab', isPlanner);
        }

        const titleEl = document.querySelector('#preview-panel-header .camera-settings-title');
        if (titleEl) {
            titleEl.textContent = isPlanner ?
                LOC('toolbar.toggle_build_planner') :
                LOC('toolbar.toggle_preview_panel');
        }

        this._toolbarRight.groups.preview.components.previewPanel?.setActive(this._isPreviewPanelOpen && !isPlanner);
        this._toolbarRight.groups.preview.components.buildPlanner?.setActive(this._isPreviewPanelOpen && isPlanner);
    }

    private _setPreviewPanelOpen(isOpen: boolean) {
        this._isPreviewPanelOpen = isOpen && this._isPreviewAvailable;

        const panel = document.getElementById('preview-panel-popover');
        if (panel) {
            panel.classList.toggle('hide', !this._isPreviewPanelOpen);
            if (this._isPreviewPanelOpen) {
                if (this._previewPanelPos) {
                    panel.style.left = `${this._previewPanelPos.x}px`;
                    panel.style.top = `${this._previewPanelPos.y}px`;
                    panel.style.right = 'auto';
                } else {
                    this._positionPreviewPanelDefault(panel);
                }
            }
        }

        this._syncPreviewPanelToolbarState();
    }

    private _positionCameraSettingsDefault(panel: HTMLElement) {
        if (typeof window === 'undefined') return;
        const expRect = ExperimentalModeManager.Get.isActive() ?
            ExperimentalModeManager.Get.getCameraSettingsAnchorRect() :
            null;
        const cameraBtn = this._toolbarRight.groups.zoom.components.cameraSettings.getElement();
        const panelWidth = panel.offsetWidth || 250;
        const panelHeight = panel.offsetHeight || 180;

        let left = window.innerWidth - panelWidth - 20;
        let top = 68;

        const btnRect = expRect ?? (cameraBtn ? cameraBtn.getBoundingClientRect() : null);
        if (btnRect) {
            top = Math.round(btnRect.bottom + 8);
            left = Math.round(btnRect.right - panelWidth);
        }

        const clampedX = Math.max(10, Math.min(window.innerWidth - panelWidth - 10, left));
        const clampedY = Math.max(10, Math.min(window.innerHeight - panelHeight - 10, top));

        panel.style.left = `${clampedX}px`;
        panel.style.top = `${clampedY}px`;
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
    }

    private _positionPreviewPanelDefault(panel: HTMLElement) {
        if (typeof window === 'undefined') return;
        const previewBtn = this._toolbarRight.groups.preview.components.previewPanel.getElement();
        const interactionBtn = this._toolbarRight.groups.preview.components.blockInteraction.getElement();
        const zoomBtn = this._toolbarRight.groups.zoom.components.zoomOut.getElement();
        const cameraSettingsBtn = this._toolbarRight.groups.zoom.components.cameraSettings.getElement();
        const panelWidth = panel.offsetWidth || 420;
        const panelHeight = panel.offsetHeight || 240;

        let left = window.innerWidth - panelWidth - 20;
        let top = 68;

        const refBtn = previewBtn || interactionBtn;
        if (refBtn) {
            const refRect = refBtn.getBoundingClientRect();
            // Located slightly to the left of the preview and toggle interaction buttons
            left = Math.round(refRect.left - panelWidth - 12);

            // Under the camera settings / zoom buttons with a small gap
            const topRefBtn = zoomBtn || cameraSettingsBtn;
            if (topRefBtn) {
                const topRect = topRefBtn.getBoundingClientRect();
                top = Math.round(topRect.bottom + 8);
            } else {
                top = Math.round(refRect.top);
            }
        }

        const clampedX = Math.max(10, Math.min(window.innerWidth - panelWidth - 10, left));
        const clampedY = Math.max(10, Math.min(window.innerHeight - panelHeight - 10, top));

        panel.style.left = `${clampedX}px`;
        panel.style.top = `${clampedY}px`;
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
    }

    private _repositionPopoversOnResize() {
        if (typeof document === 'undefined') return;
        if (this._isCameraSettingsOpen) {
            const panel = document.getElementById('camera-settings-popover');
            if (panel) {
                if (this._cameraSettingsPos) {
                    const panelWidth = panel.offsetWidth || 250;
                    const panelHeight = panel.offsetHeight || 180;
                    const clampedX = Math.max(10, Math.min(window.innerWidth - panelWidth - 10, this._cameraSettingsPos.x));
                    const clampedY = Math.max(10, Math.min(window.innerHeight - panelHeight - 10, this._cameraSettingsPos.y));
                    panel.style.left = `${clampedX}px`;
                    panel.style.top = `${clampedY}px`;
                } else {
                    this._positionCameraSettingsDefault(panel);
                }
            }
        }
        if (this._isPreviewPanelOpen) {
            const panel = document.getElementById('preview-panel-popover');
            if (panel) {
                if (this._previewPanelPos) {
                    const panelWidth = panel.offsetWidth || 420;
                    const panelHeight = panel.offsetHeight || 240;
                    const clampedX = Math.max(10, Math.min(window.innerWidth - panelWidth - 10, this._previewPanelPos.x));
                    const clampedY = Math.max(10, Math.min(window.innerHeight - panelHeight - 10, this._previewPanelPos.y));
                    panel.style.left = `${clampedX}px`;
                    panel.style.top = `${clampedY}px`;
                } else {
                    this._positionPreviewPanelDefault(panel);
                }
            }
        }
        if (this._editingLightId) {
            const panel = document.getElementById('light-settings-popover');
            if (panel && !panel.classList.contains('hide') && this._lightModalPos) {
                const panelWidth = panel.offsetWidth || 308;
                const panelHeight = panel.offsetHeight || 420;
                const clampedX = Math.max(10, Math.min(window.innerWidth - panelWidth - 10, this._lightModalPos.x));
                const clampedY = Math.max(10, Math.min(window.innerHeight - panelHeight - 10, this._lightModalPos.y));
                panel.style.left = `${clampedX}px`;
                panel.style.top = `${clampedY}px`;
            }
        }
        if (this._isDelightModalOpen) {
            const panel = document.getElementById('delight-settings-popover');
            if (panel && !panel.classList.contains('hide') && this._delightModalPos) {
                const panelWidth = panel.offsetWidth || 320;
                const panelHeight = panel.offsetHeight || 420;
                const clampedX = Math.max(10, Math.min(window.innerWidth - panelWidth - 10, this._delightModalPos.x));
                const clampedY = Math.max(10, Math.min(window.innerHeight - panelHeight - 10, this._delightModalPos.y));
                panel.style.left = `${clampedX}px`;
                panel.style.top = `${clampedY}px`;
            }
        }
    }

    public setPreviewAvailable(isAvailable: boolean) {
        this._isPreviewAvailable = isAvailable;
        if (!isAvailable) {
            this._setPreviewPanelOpen(false);
        }

        const toolbarItem = this._toolbarRight.groups.preview.components.previewPanel;
        toolbarItem?.setEnabled(isAvailable);
        const plannerItem = this._toolbarRight.groups.preview.components.buildPlanner;
        plannerItem?.setEnabled(isAvailable);
    }

    private _appContext?: AppContext;

    public bindToContext(context: AppContext) {
        this._appContext = context;
    }

    public tick(isBusy: boolean) {
        if (isBusy) {
            document.body.style.cursor = 'progress';
        } else {
            document.body.style.cursor = 'default';
        }

        const canvasColumn = UIUtil.getElementById('col-canvas');
        if (ArcballCamera.Get.isCharacterMode()) {
            canvasColumn.style.cursor = ArcballCamera.Get.isCharacterPointerLookActive() ? 'none' : 'pointer';
        } else if (PaintingPanel.Get.isCanvasEditorOpen()) {
            canvasColumn.style.cursor = 'default';
        } else if (
            ArcballCamera.Get.isUserRotating ||
            ArcballCamera.Get.isUserTranslating ||
            Renderer.Get.isGizmoDragging() ||
            Renderer.Get.isSceneLightInteracting()
        ) {
            canvasColumn.style.cursor = 'grabbing';
        } else if (PaintingPanel.Get.getVoxelTool() !== 'none') {
            canvasColumn.style.cursor = 'crosshair';
        } else if (Renderer.Get.getHoveredGizmoAxis() !== null || Renderer.Get.getHoveredSceneLightHit() !== null) {
            canvasColumn.style.cursor = 'pointer';
        } else {
            canvasColumn.style.cursor = 'grab';
        }

        for (const groupName in this._toolbarLeftDull) {
            const toolbarGroup = this._toolbarLeftDull[groupName];
            for (const toolbarItem of toolbarGroup.componentOrder) {
                toolbarGroup.components[toolbarItem].tick();
            }
        }

        for (const groupName in this._toolbarRightDull) {
            const toolbarGroup = this._toolbarRightDull[groupName];
            for (const toolbarItem of toolbarGroup.componentOrder) {
                toolbarGroup.components[toolbarItem].tick();
            }
        }

        this._syncSliceReadout();
        this._syncMonochromeToolbarState();
        this._syncLightingAvailabilityIfChanged();
        if (ExperimentalModeManager.Get.isActive()) {
            this._scaleHudEl?.classList.add('hide');
            ExperimentalModeManager.Get.syncCameraUI();
        } else {
            this._scaleHudEl?.classList.remove('hide');
            this._scaleHudBinding?.sync();
            const isCharMode = ArcballCamera.Get.isCharacterMode();
            CharacterPhysicsHUD.Get.sync(
                isCharMode,
                ArcballCamera.Get.getCharacterState(),
                isCharMode ? ArcballCamera.Get.getCharacterBlockCoords(Renderer.Get.getGridOffset()) : null,
                document.getElementById('col-canvas'),
                false,
            );
        }
        if (this._lastColorChartInspectKey && !Renderer.Get.isColorChartEnabled()) {
            this._hideColorChartInspector();
        }
    }

    private _lastSliceKey = '';
    private _syncSliceReadout(force = false) {
        if (typeof document === 'undefined') {
            return;
        }
        const el = document.getElementById('toolbar-slice-readout');
        const active = Renderer.Get.isSliceViewerEnabled();
        const stats = active ? Renderer.Get.getSliceLayerStats() : null;
        const nextKey = active && stats && stats.totalLayers > 0 ?
            `${stats.layerNumber}/${stats.totalLayers}@${stats.sliceY}` :
            'off';

        if (!force && nextKey === this._lastSliceKey) {
            return;
        }
        this._lastSliceKey = nextKey;

        if (el) {
            if (active && stats && stats.totalLayers > 0) {
                el.textContent = `${stats.layerNumber}/${stats.totalLayers}`;
                el.classList.remove('hide');
            } else {
                el.textContent = '';
                el.classList.add('hide');
            }
        }

        (this._ui.preview.components.blockList as PreviewComponent).updateSliceStatus();
    }

    public build() {
        // Build properties
        {
            const sidebarHTML = new HTMLBuilder();

            sidebarHTML.add(`<div class="container-properties">`);
            {
                sidebarHTML.add(HeaderComponent.Get.generateHTML());
                sidebarHTML.add(this._getSidebarFilterPanelHTML());

                for (const groupName of this.uiOrder) {
                    if (groupName === 'preview') {
                        continue;
                    }
                    const group = this._uiDull[groupName];
                    sidebarHTML.add(`<div class="sidebar-section-block" id="sidebar_section_${group.id}" data-section="${group.id}">`);
                    sidebarHTML.add(this._getGroupHTML(group));
                    sidebarHTML.add(`</div>`);
                    if (groupName === 'materials') {
                        sidebarHTML.add(this._getLightingSectionHTML());
                    }
                }
            }
            sidebarHTML.add(`</div>`);

            sidebarHTML.placeInto('properties');
        }

        // Build toolbar
        {
            const toolbarHTML = new HTMLBuilder();

            // Left
            toolbarHTML.add('<div class="toolbar-column">');
            for (const toolbarGroupName of this._toolbarLeft.groupsOrder) {
                const toolbarGroup = this._toolbarLeftDull[toolbarGroupName];
                if (toolbarGroupName === 'viewmode') {
                    toolbarHTML.add('<div class="toolbar-viewmode-stack">');
                    toolbarHTML.add('<div class="toolbar-group">');
                    for (const groupElementName of ['mesh', 'voxelMesh', 'blockMesh']) {
                        toolbarHTML.add(toolbarGroup.components[groupElementName].generateHTML());
                    }
                    toolbarHTML.add('</div><div class="toolbar-group toolbar-color-chart-group">');
                    toolbarHTML.add(toolbarGroup.components.colorChart.generateHTML());
                    toolbarHTML.add('</div></div>');
                } else {
                    toolbarHTML.add('<div class="toolbar-group">');
                    for (const groupElementName of toolbarGroup.componentOrder) {
                        const groupElement = toolbarGroup.components[groupElementName];
                        toolbarHTML.add(groupElement.generateHTML());
                    }
                    if (toolbarGroupName === 'sliceHeight') {
                        toolbarHTML.add(`<div class="toolbar-slice-readout hide" id="toolbar-slice-readout" title="${LOC('toolbar.slice_layer_tooltip')}"></div>`);
                    }
                    toolbarHTML.add('</div>');
                }
            }
            toolbarHTML.add('</div>');

            // Right
            toolbarHTML.add('<div class="toolbar-column">');
            for (const toolbarGroupName of this._toolbarRight.groupsOrder) {
                if (toolbarGroupName === 'preview') {
                    continue;
                }

                if (toolbarGroupName === 'camera') {
                    const cameraGroup = this._toolbarRightDull.camera;
                    const previewGroup = this._toolbarRightDull.preview;
                    toolbarHTML.add('<div class="toolbar-preview-stack">');
                    toolbarHTML.add('<div class="toolbar-group">');
                    for (const groupElementName of cameraGroup.componentOrder) {
                        toolbarHTML.add(cameraGroup.components[groupElementName].generateHTML());
                    }
                    toolbarHTML.add('</div><div class="toolbar-group toolbar-preview-button-group">');
                    toolbarHTML.add(previewGroup.components.previewPanel.generateHTML());
                    toolbarHTML.add(previewGroup.components.buildPlanner.generateHTML());
                    toolbarHTML.add('</div><div class="toolbar-group toolbar-interaction-button-group">');
                    toolbarHTML.add(previewGroup.components.blockInteraction.generateHTML());
                    toolbarHTML.add('</div></div>');
                } else {
                    toolbarHTML.add('<div class="toolbar-group">');
                    const toolbarGroup = this._toolbarRightDull[toolbarGroupName];
                    for (const groupElementName of toolbarGroup.componentOrder) {
                        const groupElement = toolbarGroup.components[groupElementName];
                        toolbarHTML.add(groupElement.generateHTML());
                    }
                    toolbarHTML.add('</div>');
                }
            }
            toolbarHTML.add('</div>');

            toolbarHTML.placeInto('toolbar');

            if (typeof document !== 'undefined') {
                document.getElementById('camera-settings-popover')?.remove();
                document.getElementById('preview-panel-popover')?.remove();
                document.getElementById('monochrome-pattern-popover')?.remove();
                document.getElementById('color-chart-inspector-popover')?.remove();
                document.getElementById('light-settings-popover')?.remove();
                document.getElementById('delight-settings-popover')?.remove();
                document.body.insertAdjacentHTML('beforeend', this._getCameraSettingsHTML());
                document.body.insertAdjacentHTML('beforeend', this._getPreviewPanelHTML());
                document.body.insertAdjacentHTML('beforeend', this._getMonochromePopoverHTML());
                document.body.insertAdjacentHTML('beforeend', this._getColorChartInspectorHTML());
                document.body.insertAdjacentHTML('beforeend', this._getLightSettingsModalHTML());
                document.body.insertAdjacentHTML('beforeend', this._getDelightSettingsModalHTML());
                this.setPreviewAvailable(this._isPreviewAvailable);
            }
        }

        // Build bottom-left camera scale HUD inside #col-canvas
        {
            const colCanvas = UIUtil.getElementById('col-canvas');
            const wrapper = document.createElement('div');
            wrapper.innerHTML = buildCameraScaleHudHTML(undefined, false).trim();
            const hudEl = wrapper.firstElementChild as HTMLElement | null;
            if (hudEl) {
                colCanvas.appendChild(hudEl);
                this._scaleHudEl = hudEl;
                this._scaleHudBinding = bindCameraScaleHud(hudEl, {
                    getScale: () => ArcballCamera.Get.getScale(),
                    setScale: (scale) => ArcballCamera.Get.setScale(scale),
                    isCharacterMode: () => ArcballCamera.Get.isCharacterMode(),
                });
            }
        }

        // Build console
        AppConsole.Get.build();

        const savedSplitSizes = (() => {
            try {
                if (typeof localStorage !== 'undefined') {
                    const saved = localStorage.getItem('sidebar_split_sizes');
                    if (saved) {
                        const parsed = JSON.parse(saved);
                        if (Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === 'number') {
                            return parsed;
                        }
                    }
                }
            } catch (_) {}
            return [22, 78];
        })();

        Split(['.column-sidebar', '.column-canvas'], {
            sizes: savedSplitSizes,
            minSize: [0, 0],
            gutterSize: 5,
            snapOffset: 0,
            onDrag: () => {
                this._updateSidebarScale();
            },
            onDragEnd: (sizes: number[]) => {
                this._updateSidebarScale();
                try {
                    if (typeof localStorage !== 'undefined') {
                        localStorage.setItem('sidebar_split_sizes', JSON.stringify(sizes));
                    }
                } catch (_) {}
            },
        });

        Split(['.column-properties', '.column-console'], {
            sizes: [85, 15],
            minSize: [0, 0],
            direction: 'vertical',
            gutterSize: 5,
        });

        this._setupSidebarScaleObserver();
    }

    private _setupSidebarScaleObserver() {
        if (typeof document === 'undefined') return;

        const propertiesCol = document.querySelector('.column-properties') as HTMLElement | null;
        const container = document.querySelector('.container-properties') as HTMLElement | null;

        if (propertiesCol) {
            propertiesCol.addEventListener('scroll', () => {
                if (!this._isScalingSidebar && container) {
                    const currentZoom = parseFloat(container.style.zoom) || 1;
                    this._unscaledScrollTop = propertiesCol.scrollTop / currentZoom;
                }
            }, { passive: true });
        }

        this._updateSidebarScale();

        const sidebar = document.querySelector('.column-sidebar') as HTMLElement | null;
        if (sidebar && typeof ResizeObserver !== 'undefined') {
            const ro = new ResizeObserver(() => {
                this._updateSidebarScale();
            });
            ro.observe(sidebar);
        }

        if (typeof window !== 'undefined') {
            window.addEventListener('resize', () => {
                this._updateSidebarScale();
                ExperimentalModeManager.Get.onWorkspaceResize();
                this._repositionPopoversOnResize();
            });
        }
    }

    private _updateSidebarScale() {
        if (typeof document === 'undefined') return;
        const propertiesCol = document.querySelector('.column-properties') as HTMLElement | null;
        const container = document.querySelector('.container-properties') as HTMLElement | null;
        if (!propertiesCol || !container) return;

        const sidebar = document.querySelector('.column-sidebar') as HTMLElement | null;
        // Sidebar column width with subpixel precision, completely immune to scrollbar toggles in children
        const availWidth = sidebar ? sidebar.getBoundingClientRect().width : propertiesCol.offsetWidth;
        if (availWidth <= 0) return;

        // Base nominal width where controls reach standard 1.0 proportions
        const nominalWidth = 460;

        let targetZoom: string;
        let targetWidth: string;
        let scale: number;

        if (availWidth >= nominalWidth) {
            // When stretching wider, stretch across the entire width without empty gaps
            scale = 1;
            targetZoom = '1';
            targetWidth = '100%';
        } else {
            // Unrestricted downscaling: shrink smoothly without any lower limit or jumps
            scale = Math.max(0.001, availWidth / nominalWidth);
            targetZoom = scale.toString();
            targetWidth = `${nominalWidth}px`;
        }

        this._isScalingSidebar = true;

        if (container.style.zoom !== targetZoom) {
            container.style.zoom = targetZoom;
        }
        if (container.style.width !== targetWidth) {
            container.style.width = targetWidth;
        }
        if (container.style.maxWidth !== 'none') {
            container.style.maxWidth = 'none';
        }

        // Scale console synchronously with the properties panel
        const innerConsole = document.getElementById('inner-console') as HTMLElement | null;
        if (innerConsole) {
            if (innerConsole.style.zoom !== targetZoom) {
                innerConsole.style.zoom = targetZoom;
            }
            if (innerConsole.style.width !== targetWidth) {
                innerConsole.style.width = targetWidth;
            }
        }

        // Notify open comboboxes to update position and scale in real-time
        document.dispatchEvent(new CustomEvent('sidebar-resize'));

        // Restore scroll position smoothly proportional to content scale
        if (this._unscaledScrollTop > 0) {
            const maxScroll = propertiesCol.scrollHeight - propertiesCol.clientHeight;
            if (maxScroll > 0) {
                propertiesCol.scrollTop = Math.min(maxScroll, Math.round(this._unscaledScrollTop * scale));
            }
        }

        this._isScalingSidebar = false;
    }

    private _forEachComponent(action: EAction, functor: (component: ConfigComponent<unknown, unknown>) => void) {
        const group = this._getGroup(action);

        for (const elementName of group.componentOrder) {
            const element = group.components[elementName];
            functor(element);
        }
    }

    private _getGroupHeadingLabel(action: EAction): TLocalisedString {
        switch (action) {
            case EAction.Settings:
                return LOC('settings.heading');
            case EAction.Import:
                return LOC('import.heading');
            case EAction.Materials:
                return LOC('materials.heading');
            case EAction.Voxelise:
                return LOC('voxelise.heading');
            case EAction.VoxelPost:
                return LOC('voxel_post.heading');
            case EAction.Assign:
                return LOC('assign.heading');
            case EAction.Preview:
                return LOC('preview.heading');
            case EAction.Export:
                return LOC('export.heading');
        }
        ASSERT(false);
    }

    private _getGroupButtonLabel(action: EAction): TLocalisedString {
        switch (action) {
            case EAction.Import:
                return LOC('import.button');
            case EAction.Materials:
                return LOC('materials.button');
            case EAction.Voxelise:
                return LOC('voxelise.button');
            case EAction.VoxelPost:
                return LOC('voxel_post.button');
            case EAction.Assign:
                return LOC('assign.button');
            case EAction.Preview:
                return LOC('preview.button');
            case EAction.Export:
                return LOC('export.button');
        }
        ASSERT(false, `Cannot get label of '${action}'`);
    }

    private _handleLanguageChange() {
        HeaderComponent.Get.refresh();


        Object.values(this._toolbarLeft.groups).forEach((group) => {
            Object.values(group.components).forEach((comp) => {
                comp.updateTranslation();
            });
        });

        Object.values(this._toolbarRight.groups).forEach((group) => {
            Object.values(group.components).forEach((comp) => {
                comp.updateTranslation();
            });
        });


        for (let i = 0; i < EAction.MAX; ++i) {
            const group = this._getGroup(i);
            const header = document.getElementById(`component_header_${group.id}`);

            group.label = this._getGroupHeadingLabel(i);
            if (header) {
                header.innerHTML = MiscComponents.createGroupHeader(group.label);
            }

            if (group.execButton !== undefined) {
                const newButtonLabel = this._getGroupButtonLabel(i);
                group.execButton.setLabel(newButtonLabel).updateLabel();
            }

            if (i === EAction.Assign) {
                const autoBtn = document.getElementById('assign-auto-update-btn');
                if (autoBtn) {
                    autoBtn.textContent = LOC('assign.auto_update_button');
                    autoBtn.setAttribute('title', LOC('assign.auto_update_tooltip'));
                    autoBtn.setAttribute('aria-label', LOC('assign.auto_update_button'));
                }
            }

            if (i === EAction.Export) {
                this._ui.export.components.structureName.setPlaceholder(LOC('export.components.structure_name_placeholder'));
            }

            this._forEachComponent(i, (component) => {
                component.refresh();
            });
        }

        const filterTitle = document.querySelector('#sidebar-section-filter-panel .sidebar-filter-title');
        if (filterTitle) {
            filterTitle.textContent = LOC('sidebar_filter.title');
        }
        const filterHint = document.querySelector('#sidebar-section-filter-panel .sidebar-filter-hint');
        if (filterHint) {
            filterHint.textContent = LOC('sidebar_filter.hint');
        }
        SIDEBAR_FILTER_SECTIONS.forEach((sec) => {
            const btn = document.querySelector(`.sidebar-filter-toggle[data-section="${sec}"]`);
            if (btn) {
                btn.textContent = this._getSidebarFilterToggleLabel(sec);
            }
        });

        const saveVoxelBtn = document.getElementById('voxelise-save-btn');
        if (saveVoxelBtn) {
            saveVoxelBtn.textContent = LOC('voxelise.save_button');
            saveVoxelBtn.setAttribute('title', LOC('voxelise.save_tooltip'));
        }
        const loadVoxelBtn = document.getElementById('voxelise-load-btn');
        if (loadVoxelBtn) {
            loadVoxelBtn.textContent = LOC('voxelise.load_button');
            loadVoxelBtn.setAttribute('title', LOC('voxelise.load_tooltip'));
        }
        const voxelPostResetBtn = document.getElementById('voxel-post-reset-btn');
        if (voxelPostResetBtn) {
            voxelPostResetBtn.textContent = LOC('voxel_post.reset_button');
            voxelPostResetBtn.setAttribute('title', LOC('voxel_post.reset_tooltip'));
        }
        const sculptingTitle = document.querySelector('#voxel-subblock-sculpting-toggle .voxel-subblock-title');
        if (sculptingTitle) {
            sculptingTitle.textContent = LOC('voxel_post.sculpting.title');
        }
        SculptingPanel.Get.refreshTranslations();
        this._refreshMorphStackUI();
        const paintingTitle = document.querySelector('#voxel-subblock-painting-toggle .voxel-subblock-title');
        if (paintingTitle) {
            paintingTitle.textContent = LOC('voxel_post.painting.title');
        }
        PaintingPanel.Get.refreshTranslations();

        this._syncPreviewPanelToolbarState();
        const cameraTitle = document.querySelector('#camera-settings-header .camera-settings-title');
        if (cameraTitle) {
            cameraTitle.textContent = LOC('toolbar.camera_settings');
        }
        const closeText = LOC('misc.close');
        ['camera-settings-close', 'preview-panel-close', 'monochrome-popover-close', 'color-chart-inspector-close', 'light-settings-close', 'delight-settings-close'].forEach((id) => {
            const btn = document.getElementById(id);
            if (btn) {
                btn.setAttribute('title', closeText);
                btn.setAttribute('aria-label', closeText);
            }
        });
        const camFieldLabels: Array<[string, 'camera_rotation_speed' | 'camera_pan_speed' | 'camera_zoom_speed']> = [
            ['camera-rot-speed', 'camera_rotation_speed'],
            ['camera-pan-speed', 'camera_pan_speed'],
            ['camera-zoom-speed', 'camera_zoom_speed'],
        ];
        camFieldLabels.forEach(([inputId, key]) => {
            const fieldLabel = LOC(`toolbar.${key}`);
            const labelEl = document.querySelector(`label[for="${inputId}"]`);
            if (labelEl) {
                labelEl.textContent = fieldLabel;
            }
            const wheelBtn = document.querySelector(`.camera-setting-wheel-btn[data-target="${inputId}"]`);
            if (wheelBtn) {
                wheelBtn.setAttribute('title', LOC('toolbar.camera_speed_wheel_hint', { label: fieldLabel }));
            }
        });
        const sliceReadout = document.getElementById('toolbar-slice-readout');
        if (sliceReadout) {
            sliceReadout.title = LOC('toolbar.slice_layer_tooltip');
        }
        this._syncSliceReadout(true);
        this._refreshMonochromePopoverTranslations();
        this._refreshColorChartInspectorTranslations();
        this._refreshLightingSectionTranslations();
        ExperimentalModeManager.Get.refreshTranslations();
        CharacterPhysicsHUD.Get.refreshTranslations();
        this._scaleHudBinding?.refreshTranslations();

        AppConsole.success(LOC('settings.changed_language'));
    }

    /**
     * Rebuilds the HTML for all components in an action group.
     */
    public refreshComponents(action: EAction) {
        const group = this._getGroup(action);

        const element = document.getElementById(`subcomponents_${group.id}`);
        ASSERT(element !== null);

        element.innerHTML = this._getComponentsHTML(group);

        this._forEachComponent(action, (component) => {
            component.registerEvents();
            component.finalise();
        });
    }

    private _getComponentsHTML(group: Group) {
        let groupHTML = '';
        for (const elementName of group.componentOrder) {
            const element = group.components[elementName];
            ASSERT(element !== undefined, `No element for: ${elementName}`);
            groupHTML += element.generateHTML();
        }
        return groupHTML;
    }

    private _getSidebarFilterToggleLabel(section: TSidebarSectionId): TLocalisedString {
        switch (section) {
            case 'settings':
                return LOC('sidebar_filter.settings');
            case 'import':
                return LOC('sidebar_filter.import');
            case 'materials':
                return LOC('sidebar_filter.materials');
            case 'lighting':
                return LOC('sidebar_filter.lighting');
            case 'voxelise':
                return LOC('sidebar_filter.voxelise');
            case 'voxelPost':
                return LOC('sidebar_filter.voxelPost');
            case 'assign':
                return LOC('sidebar_filter.assign');
            case 'export':
                return LOC('sidebar_filter.export');
        }
    }

    private _getSidebarFilterPanelHTML(): string {
        const togglesHTML = SIDEBAR_FILTER_SECTIONS.map((sec) => `
            <button
                type="button"
                class="sidebar-filter-toggle"
                data-section="${sec}"
                aria-pressed="false"
            >${this._getSidebarFilterToggleLabel(sec)}</button>
        `).join('');

        return `
            <div class="sidebar-section-filter-panel" id="sidebar-section-filter-panel">
                <div class="sidebar-filter-header">
                    <span class="sidebar-filter-title">${LOC('sidebar_filter.title')}</span>
                    <span class="sidebar-filter-hint">${LOC('sidebar_filter.hint')}</span>
                </div>
                <div class="sidebar-filter-grid">
                    ${togglesHTML}
                </div>
            </div>
        `;
    }

    private _syncSidebarSectionFilterUI(): void {
        if (typeof document === 'undefined') {
            return;
        }
        const visibleMap = computeVisibleSidebarSections(this._activeSidebarSections);

        SIDEBAR_FILTER_SECTIONS.forEach((sec) => {
            const btn = document.querySelector(`.sidebar-filter-toggle[data-section="${sec}"]`) as HTMLButtonElement | null;
            const isSelected = this._activeSidebarSections.has(sec);
            if (btn) {
                btn.classList.toggle('active', isSelected);
                btn.setAttribute('aria-pressed', String(isSelected));
            }
            const sectionEl = document.getElementById(`sidebar_section_${sec}`);
            if (sectionEl) {
                sectionEl.classList.toggle('is-section-hidden', !visibleMap[sec]);
            }
        });

        document.dispatchEvent(new CustomEvent('sidebar-resize'));
    }

    public syncVoxelIOButtons(): void {
        if (typeof document === 'undefined') {
            return;
        }
        const busy = this._appContext?.isActionBusy() ?? false;
        const workerReady = this._appContext?.isWorkerReady() ?? false;
        const hasVoxels = this._appContext?.hasVoxelMesh() ?? false;

        const saveBtn = document.getElementById('voxelise-save-btn') as HTMLButtonElement | null;
        if (saveBtn) {
            saveBtn.disabled = busy || !hasVoxels;
        }
        const loadBtn = document.getElementById('voxelise-load-btn') as HTMLButtonElement | null;
        if (loadBtn) {
            loadBtn.disabled = busy || !workerReady;
        }
    }

    private _getGroupHTML(group: Group) {
        let execHTML = group.execButton?.generateHTML() ?? '';
        if (group.id === 'assign') {
            execHTML = `<div class="assign-algo-tone-tools hide" id="assign-algo-tone-tools">
                <button type="button" class="assign-tone-tool-btn" id="assign-grayscale-preview-btn" aria-pressed="false">${LOC('toolbar.grayscale_mode')}</button>
                <button type="button" class="assign-tone-tool-btn hide" id="assign-mono-pattern-btn">${LOC('toolbar.monochrome_pattern_btn')}</button>
            </div>
            <div class="assign-action-row">
                ${group.execButton?.generateHTML() ?? ''}
                <button
                    type="button"
                    id="assign-auto-update-btn"
                    class="assign-auto-update-btn is-hidden"
                    title="${LOC('assign.auto_update_tooltip')}"
                    aria-label="${LOC('assign.auto_update_button')}"
                    aria-pressed="false"
                >${LOC('assign.auto_update_button')}</button>
            </div>`;
        } else if (group.id === 'voxelise') {
            execHTML = `<div class="morph-stack-panel" id="voxel-morph-stack-panel">
                <div class="morph-stack-header">
                    <span class="morph-stack-title" id="morph-stack-title">${LOC('voxelise.components.morph_stack_title')}</span>
                    <button type="button" class="morph-stack-add-btn" id="morph-stack-add-btn">+ ${LOC('voxelise.components.morph_stack_add')}</button>
                </div>
                <div class="morph-stack-list" id="voxel-morph-stack-list"></div>
            </div>
            ${group.execButton?.generateHTML() ?? ''}
            <div class="voxel-io-action-row">
                <button
                    type="button"
                    id="voxelise-save-btn"
                    class="voxel-io-btn"
                    title="${LOC('voxelise.save_tooltip')}"
                    disabled
                >${LOC('voxelise.save_button')}</button>
                <button
                    type="button"
                    id="voxelise-load-btn"
                    class="voxel-io-btn"
                    title="${LOC('voxelise.load_tooltip')}"
                    disabled
                >${LOC('voxelise.load_button')}</button>
                <input
                    type="file"
                    id="voxelise-load-file-input"
                    accept=".json,.voxels.json"
                    class="hide"
                />
            </div>`;
        } else if (group.id === 'voxelPost') {
            execHTML = `<div class="voxel-post-action-row">
                ${group.execButton?.generateHTML() ?? ''}
                <button
                    type="button"
                    id="voxel-post-reset-btn"
                    class="voxel-post-reset-btn"
                    title="${LOC('voxel_post.reset_tooltip')}"
                    disabled
                >${LOC('voxel_post.reset_button')}</button>
            </div>`;
        }
        let voxelSubblocksHTML = '';
        if (group.id === 'voxelPost') {
            const sculptIcon = `
                <svg class="voxel-subblock-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M12 3l8 4.5v9l-8 4.5l-8 -4.5v-9l8 -4.5" />
                    <path d="M12 12l8 -4.5" />
                    <path d="M12 12v9" />
                    <path d="M12 12l-8 -4.5" />
                </svg>`;
            const paintIcon = `
                <svg class="voxel-subblock-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M3 21v-4a4 4 0 1 1 4 4h-4" />
                    <path d="M21 3a16 16 0 0 0 -12.8 10.2" />
                    <path d="M21 3a16 16 0 0 1 -10.2 12.8" />
                    <path d="M10.6 9a9 9 0 0 1 4.4 4.4" />
                </svg>`;
            const chevronIcon = `
                <svg class="voxel-subblock-chevron" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <polyline points="6 9 12 15 18 9" />
                </svg>`;
            voxelSubblocksHTML = `
                <div class="voxel-subblocks-container hide" hidden>
                    <div class="voxel-subblock" id="voxel-subblock-sculpting">
                        <button
                            type="button"
                            class="voxel-subblock-header"
                            id="voxel-subblock-sculpting-toggle"
                            aria-expanded="false"
                            aria-controls="voxel-subblock-sculpting-body"
                        >
                            ${sculptIcon}
                            <span class="voxel-subblock-title">${LOC('voxel_post.sculpting.title')}</span>
                            ${chevronIcon}
                        </button>
                        <div class="voxel-subblock-body hide" id="voxel-subblock-sculpting-body">
                            ${SculptingPanel.Get.generateHTML()}
                        </div>
                    </div>
                    <div class="voxel-subblock" id="voxel-subblock-painting">
                        <button
                            type="button"
                            class="voxel-subblock-header"
                            id="voxel-subblock-painting-toggle"
                            aria-expanded="false"
                            aria-controls="voxel-subblock-painting-body"
                        >
                            ${paintIcon}
                            <span class="voxel-subblock-title">${LOC('voxel_post.painting.title')}</span>
                            ${chevronIcon}
                        </button>
                        <div class="voxel-subblock-body hide" id="voxel-subblock-painting-body">
                            ${PaintingPanel.Get.generateHTML()}
                        </div>
                    </div>
                </div>
            `;
        }
        return `
            <div id="component_header_${group.id}">
                ${MiscComponents.createGroupHeader(group.label)}
            </div>
            <div class="component-group" id="subcomponents_${group.id}">
                ${this._getComponentsHTML(group)}
            </div>
            ${execHTML}
            ${voxelSubblocksHTML}
        `;
    }

    public getActionButton(action: EAction) {
        const group = this._getGroup(action);
        return group.execButton;
    }

    public getExportGlbButton(): ButtonComponent | undefined {
        return undefined;
    }

    public setStructureName(name: string) {
        this._ui.export.components.structureName.setValue(name);
        (this._ui.preview.components.blockList as PreviewComponent).setStructureName(name);
    }

    public registerEvents() {
        HeaderComponent.Get.setOnEnterExperimental(() => {
            this.enterExperimentalMode();
        });
        ExperimentalModeManager.Get.setHooks({
            onExitRequested: () => {
                this.exitExperimentalMode();
            },
            onToggleCameraSettings: () => {
                this._toggleCameraSettings();
            },
            onCloseCameraSettings: () => {
                if (this._isCameraSettingsOpen) {
                    this._isCameraSettingsOpen = false;
                    document.getElementById('camera-settings-popover')?.classList.add('hide');
                    this._toolbarRight.groups.zoom.components.cameraSettings?.setActive(false);
                }
            },
            isCameraSettingsOpen: () => this._isCameraSettingsOpen,
            onLayoutChanged: () => {
                this._repositionPopoversOnResize();
            },
        });
        HeaderComponent.Get.registerEvents();
        HeaderComponent.Get.finalise();

        for (let action = 0; action < EAction.MAX; ++action) {
            this._forEachComponent(action, (component) => {
                component.registerEvents();
                component.finalise();
            });

            const group = this._getGroup(action);
            group.execButton?.registerEvents();
            group.execButton?.finalise();
        }

        // Register toolbar left
        for (const toolbarGroupName of this._toolbarLeft.groupsOrder) {
            const toolbarGroup = this._toolbarLeftDull[toolbarGroupName];
            for (const groupElementName of toolbarGroup.componentOrder) {
                const element = toolbarGroup.components[groupElementName];
                element.registerEvents();
                element.finalise();
            }
        }
        // Register toolbar right
        for (const toolbarGroupName of this._toolbarRight.groupsOrder) {
            const toolbarGroup = this._toolbarRightDull[toolbarGroupName];
            for (const groupElementName of toolbarGroup.componentOrder) {
                const element = toolbarGroup.components[groupElementName];
                element.registerEvents();
                element.finalise();
            }
        }

        this._updateVoxeliseControls(this._ui.voxelise.components.hollow.getEnabled());

        const assignComponents = this._ui.assign.components;
        const radialTone = assignComponents.dichromeToneBias as RadialToneDistributionComponent;
        radialTone.syncFloatingBrightness(assignComponents.brightnessOffset.getValue());
        radialTone.syncFloatingContrast(assignComponents.contrastOffset.getValue());
        radialTone.setFloatingAssignDelegates({
            onBrightnessChange: (value: number) => {
                if (assignComponents.brightnessOffset.getEnabled() && assignComponents.brightnessOffset.getValue() !== value) {
                    assignComponents.brightnessOffset.setValue(value);
                }
            },
            onContrastChange: (value: number) => {
                if (assignComponents.contrastOffset.getEnabled() && assignComponents.contrastOffset.getValue() !== value) {
                    assignComponents.contrastOffset.setValue(value);
                }
            },
            onAssignClick: () => {
                if (this._ui.assign.execButton?.enabled) {
                    this._appContext?.do(EAction.Assign);
                }
            },
            onAutoAssignToggle: () => {
                this.toggleAutoAssign();
            },
        });

        if (typeof document !== 'undefined') {
            document.getElementById('assign-auto-update-btn')?.addEventListener('click', () => {
                this.toggleAutoAssign();
            });

            document.querySelectorAll('.sidebar-filter-toggle').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const sectionId = (btn as HTMLElement).dataset.section as TSidebarSectionId | undefined;
                    if (!sectionId) {
                        return;
                    }
                    this._activeSidebarSections = toggleSidebarSection(this._activeSidebarSections, sectionId);
                    this._syncSidebarSectionFilterUI();
                });
            });

            document.getElementById('voxelise-save-btn')?.addEventListener('click', () => {
                this._appContext?.saveVoxelModel();
            });

            const voxelLoadInput = document.getElementById('voxelise-load-file-input') as HTMLInputElement | null;
            document.getElementById('voxelise-load-btn')?.addEventListener('click', () => {
                if (voxelLoadInput) {
                    voxelLoadInput.value = '';
                    voxelLoadInput.click();
                }
            });

            voxelLoadInput?.addEventListener('change', async () => {
                const file = voxelLoadInput.files?.[0];
                voxelLoadInput.value = '';
                if (!file) {
                    return;
                }
                const text = await file.text();
                await this._appContext?.loadVoxelModel(text, file.name);
            });

            document.getElementById('voxel-post-reset-btn')?.addEventListener('click', () => {
                this._appContext?.resetVoxelPost();
            });

            const bindSubblockToggle = (toggleId: string, bodyId: string, blockId: string) => {
                const toggleBtn = document.getElementById(toggleId);
                const bodyEl = document.getElementById(bodyId);
                const blockEl = document.getElementById(blockId);
                toggleBtn?.addEventListener('click', () => {
                    if (!bodyEl || !blockEl) return;
                    const willOpen = bodyEl.classList.contains('hide');
                    bodyEl.classList.toggle('hide', !willOpen);
                    blockEl.classList.toggle('open', willOpen);
                    toggleBtn.setAttribute('aria-expanded', String(willOpen));
                });
            };
            bindSubblockToggle('voxel-subblock-sculpting-toggle', 'voxel-subblock-sculpting-body', 'voxel-subblock-sculpting');
            bindSubblockToggle('voxel-subblock-painting-toggle', 'voxel-subblock-painting-body', 'voxel-subblock-painting');
            SculptingPanel.Get.registerEvents();
            PaintingPanel.Get.registerEvents();
            this._registerMorphStackEvents();
            this._registerAssignToneToolsEvents();

            this._syncSidebarSectionFilterUI();
            this.syncVoxelIOButtons();
            this._syncVoxelPostActionButtons();
        }

        this._updateBlockSelectionControls(
            assignComponents.blockSelectionAlgorithm.getValue(),
            assignComponents.blockSelectionAlgorithm.getEnabled(),
        );

        this._registerCameraSettingsEvents();
        this._registerPreviewPanelEvents();
        this._registerMonochromePopoverEvents();
        this._registerColorChartInspectorEvents();
        this._registerLightingEvents();

        if (typeof window !== 'undefined') {
            const moveKeyCodes = new Set([
                'KeyW', 'KeyA', 'KeyS', 'KeyD',
                'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
                'ShiftLeft', 'ShiftRight',
                'Space',
                'ControlLeft', 'ControlRight',
            ]);
            const isEditableTarget = () => {
                const activeEl = document.activeElement as HTMLElement | null;
                if (!activeEl) {
                    return false;
                }
                const tag = activeEl.tagName;
                return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || activeEl.isContentEditable;
            };
            const isCharacterInputActive = () => {
                return ExperimentalModeManager.Get.isActive() ?
                    ExperimentalModeManager.Get.isActiveCameraInCharacterMode() :
                    ArcballCamera.Get.isCharacterMode();
            };

            window.addEventListener('keydown', (e: KeyboardEvent) => {
                if (isEditableTarget()) {
                    return;
                }
                const charActive = isCharacterInputActive();
                if (moveKeyCodes.has(e.code) && !e.metaKey && !e.altKey) {
                    this._heldMoveKeys.add(e.code);
                    if (charActive) {
                        if (e.code === 'Space' && !e.repeat) {
                            const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
                            if (nowMs - this._lastSpaceDownMs <= 300) {
                                this._pendingToggleFlight = true;
                                this._lastSpaceDownMs = 0;
                            } else {
                                this._lastSpaceDownMs = nowMs;
                            }
                        }
                        if (
                            e.code.startsWith('Arrow') ||
                            e.code === 'Space' ||
                            ((e.ctrlKey || this._heldMoveKeys.has('ControlLeft') || this._heldMoveKeys.has('ControlRight')) &&
                                (e.code === 'KeyA' || e.code === 'KeyS' || e.code === 'KeyD'))
                        ) {
                            e.preventDefault();
                        }
                    }
                }
                if (!Renderer.Get.isSliceViewerEnabled()) {
                    return;
                }
                if (e.key === '[' || e.code === 'BracketLeft') {
                    e.preventDefault();
                    Renderer.Get.decrementSliceHeight();
                    this._syncSliceReadout(true);
                } else if (e.key === ']' || e.code === 'BracketRight') {
                    e.preventDefault();
                    Renderer.Get.incrementSliceHeight();
                    this._syncSliceReadout(true);
                }
            });

            window.addEventListener('keyup', (e: KeyboardEvent) => {
                this._heldMoveKeys.delete(e.code);
                if (e.code === 'Space' && !isEditableTarget() && isCharacterInputActive()) {
                    e.preventDefault();
                }
            });

            window.addEventListener('blur', () => {
                this._heldMoveKeys.clear();
                this._lastSpaceDownMs = 0;
                this._pendingToggleFlight = false;
            });
        }
    }

    public consumeCharacterMoveInput(): ICharacterMoveInput {
        const toggleFlight = this._pendingToggleFlight;
        this._pendingToggleFlight = false;

        const activeEl = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
        if (activeEl) {
            const tag = activeEl.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || activeEl.isContentEditable) {
                return { forward: 0, strafe: 0, sprint: false, jump: false, crouch: false, toggleFlight: false };
            }
        }
        const forward = (this._heldMoveKeys.has('KeyW') || this._heldMoveKeys.has('ArrowUp') ? 1 : 0) -
            (this._heldMoveKeys.has('KeyS') || this._heldMoveKeys.has('ArrowDown') ? 1 : 0);
        const strafe = (this._heldMoveKeys.has('KeyD') || this._heldMoveKeys.has('ArrowRight') ? 1 : 0) -
            (this._heldMoveKeys.has('KeyA') || this._heldMoveKeys.has('ArrowLeft') ? 1 : 0);
        const sprint = this._heldMoveKeys.has('ShiftLeft') || this._heldMoveKeys.has('ShiftRight');
        const jump = this._heldMoveKeys.has('Space');
        const crouch = this._heldMoveKeys.has('ControlLeft') || this._heldMoveKeys.has('ControlRight');
        return { forward, strafe, sprint, jump, crouch, toggleFlight };
    }

    public get layout() {
        return this._ui;
    }

    public get layoutDull() {
        return this._uiDull;
    }

    /**
     * Enable a specific action.
     */
    public enable(action: EAction) {
        if (action < EAction.MAX) {
            this._forEachComponent(action, (component) => {
                component.setEnabled(true);
            });
            const canEnableExec = (action !== EAction.Import) || (this._ui.import.components.input.hasValue());
            const group = this._getGroup(action);
            group.execButton?.setEnabled(canEnableExec);
            if (action === EAction.VoxelPost) {
                this._syncVoxelPostActionButtons();
            }
            if (action === EAction.Assign) {
                const assignComponents = this._ui.assign.components;
                this._updateBlockSelectionControls(
                    assignComponents.blockSelectionAlgorithm.getValue(),
                    assignComponents.blockSelectionAlgorithm.getEnabled(),
                );
            }
        }
    }

    /**
     * Enable all actions up to and including a specific action.
     */
    public enableTo(action: EAction) {
        const hasMesh = this._appContext?.hasImportedMesh() ?? false;
        for (let i = 0; i <= action; ++i) {
            if (!hasMesh && (i === EAction.Materials || i === EAction.Voxelise)) {
                continue;
            }
            this.enable(i);
        }
        this.syncVoxelIOButtons();
        this._syncVoxelPostActionButtons();
        this._syncLightingUI(Renderer.Get.getSceneLights(), Renderer.Get.getSelectedLightId());
    }

    /**
     * Disable a specific action and its dependent actions.
     */
    public disable(action: EAction) {
        if (action <= EAction.Assign) {
            this.cancelAutoAssign();
        }
        for (let i = action; i < EAction.MAX; ++i) {
            this._forEachComponent(i, (component) => {
                component.setEnabled(false);
            });

            const group = this._getGroup(i);
            group.execButton?.setEnabled(false);
        }
        if (action <= EAction.Assign) {
            const assignComponents = this._ui.assign.components;
            this._updateBlockSelectionControls(
                assignComponents.blockSelectionAlgorithm.getValue(),
                false,
            );
        }
        this.syncVoxelIOButtons();
        this._syncVoxelPostActionButtons();
        this._syncLightingUI(Renderer.Get.getSceneLights(), Renderer.Get.getSelectedLightId());
    }

    public resetVoxelPostControls(): void {
        this._ui.voxelPost.components.rotation.setValue(new Vector3(0, 0, 0));
    }

    private _syncVoxelPostActionButtons(): void {
        if (typeof document === 'undefined') {
            return;
        }
        const state = computeVoxelPostControlState({
            groupEnabled: Boolean(this._ui.voxelPost.execButton?.enabled),
            hasVoxelMesh: this._appContext?.hasVoxelMesh() ?? false,
        });

        const resetBtn = document.getElementById('voxel-post-reset-btn') as HTMLButtonElement | null;
        if (resetBtn) {
            resetBtn.disabled = !state.resetButtonEnabled;
        }
        PaintingPanel.Get.syncActionStates();
    }

    /**
     * Disables all the actions.
     */
    public disableAll() {
        this.disable(EAction.Settings);
    }

    public canRunAutoAssign(): boolean {
        const components = this._ui.assign.components;
        const algo = components.blockSelectionAlgorithm.getValue();
        if (!this._autoAssignEnabled || !isMultiBlockWeightedAlgorithm(algo)) {
            return false;
        }
        if (!components.blockSelectionAlgorithm.getEnabled()) {
            return false;
        }
        const selectedBlocks = (algo === 'dichrome' && components.dichromeMonochromeMode.getValue()) ?
            components.dichromeMonoBlocks.getValue() :
            components.dichromePalette.getValue();
        return selectedBlocks.length >= 2 && new Set(selectedBlocks).size >= 2;
    }

    public toggleAutoAssign(): void {
        const components = this._ui.assign.components;
        const algo = components.blockSelectionAlgorithm.getValue();
        const groupEnabled = components.blockSelectionAlgorithm.getEnabled();
        if (!isMultiBlockWeightedAlgorithm(algo) || !groupEnabled) {
            return;
        }

        this._autoAssignEnabled = !this._autoAssignEnabled;
        this._updateBlockSelectionControls(algo, groupEnabled);

        if (this._autoAssignEnabled) {
            this._scheduleAutoAssignIfActive();
        } else {
            this.cancelAutoAssign();
        }
    }

    public cancelAutoAssign(): void {
        this._autoAssignScheduler.cancel();
    }

    public setAutoAssignRunning(isRunning: boolean): void {
        this._autoAssignRunning = isRunning;
        const assignBtn = this._ui.assign.execButton;
        if (assignBtn) {
            if (isRunning) {
                assignBtn.startLoading().setProgress(0.25);
            } else {
                assignBtn.resetLoading();
            }
        }
        this._syncAssignFooterUI();
    }

    public enableExportAfterAutoAssign(): void {
        this.enable(EAction.Preview);
        this.enable(EAction.Export);
    }

    private _scheduleAutoAssignIfActive(): void {
        if (this.canRunAutoAssign()) {
            this._autoAssignScheduler.schedule();
        }
    }

    private _syncAssignFooterUI(controlState?: IAssignControlState): void {
        const components = this._ui.assign.components;
        const groupEnabled = components.blockSelectionAlgorithm.getEnabled();
        const state = controlState ?? computeAssignControlState({
            algorithm: components.blockSelectionAlgorithm.getValue(),
            groupEnabled,
            autoAssignEnabled: this._autoAssignEnabled,
            requestedCalculateLighting: components.calculateLighting.getValue(),
        });

        if (typeof document !== 'undefined') {
            const autoBtn = document.getElementById('assign-auto-update-btn') as HTMLButtonElement | null;
            if (autoBtn) {
                autoBtn.classList.toggle('is-hidden', !state.autoAssignButtonVisible);
                autoBtn.classList.toggle('is-active', state.autoAssignActive);
                autoBtn.disabled = !state.autoAssignButtonEnabled;
                autoBtn.setAttribute('aria-pressed', String(state.autoAssignActive));
            }
        }

        const assignBtn = this._ui.assign.execButton;
        const radialTone = components.dichromeToneBias as RadialToneDistributionComponent;
        radialTone.syncFloatingAssignState({
            assignEnabled: Boolean(assignBtn?.enabled) && !this._autoAssignRunning,
            assignLoading: this._autoAssignRunning,
            autoAssignEnabled: state.autoAssignButtonEnabled,
            autoAssignActive: state.autoAssignActive,
            slidersEnabled: components.brightnessOffset.getEnabled() && components.contrastOffset.getEnabled(),
        });
    }

    public getMorphStack(): IMorphModifierStep[] {
        return this._morphStack.map((s) => ({ ...s }));
    }

    private _registerMorphStackEvents(): void {
        if (typeof document === 'undefined') return;
        document.getElementById('morph-stack-add-btn')?.addEventListener('click', () => {
            this._morphStack.push({
                id: `morph_${this._morphSeqCounter++}`,
                mode: 'close',
                passes: 1,
                enabled: true,
            });
            this._refreshMorphStackUI();
        });
        this._refreshMorphStackUI();
    }

    private _refreshMorphStackUI(): void {
        if (typeof document === 'undefined') return;
        const titleEl = document.getElementById('morph-stack-title');
        if (titleEl) titleEl.textContent = LOC('voxelise.components.morph_stack_title');
        const addBtn = document.getElementById('morph-stack-add-btn');
        if (addBtn) addBtn.textContent = `+ ${LOC('voxelise.components.morph_stack_add')}`;
        const listEl = document.getElementById('voxel-morph-stack-list');
        if (!listEl) return;

        if (this._morphStack.length === 0) {
            listEl.innerHTML = `<div class="morph-stack-empty">${this._escapeMonoHTML(LOC('voxelise.components.morph_stack_empty'))}</div>`;
            return;
        }

        const modes: Array<{ value: TMorphStepMode; label: string }> = [
            { value: 'close', label: LOC('voxelise.components.morph_close') },
            { value: 'smooth', label: LOC('voxelise.components.morph_smooth') },
            { value: 'bevel', label: LOC('voxelise.components.morph_bevel') },
            { value: 'fill-cavities', label: LOC('voxelise.components.morph_fill_cavities') },
            { value: 'dilate', label: LOC('voxelise.components.morph_dilate') },
            { value: 'erode', label: LOC('voxelise.components.morph_erode') },
        ];

        listEl.innerHTML = this._morphStack.map((step, idx) => {
            const opts = modes.map((m) =>
                `<option value="${m.value}" ${step.mode === m.value ? 'selected' : ''}>${this._escapeMonoHTML(m.label)}</option>`,
            ).join('');
            return `
                <div class="morph-stack-item ${step.enabled ? '' : 'is-disabled'}" data-morph-id="${step.id}">
                    <input type="checkbox" class="morph-step-enabled" ${step.enabled ? 'checked' : ''} aria-label="${step.id}" />
                    <select class="morph-step-mode">${opts}</select>
                    <input type="number" class="morph-step-passes" min="1" max="3" step="1" value="${step.passes}" title="${this._escapeMonoHTML(LOC('voxelise.components.morph_passes'))}" />
                    <button type="button" class="morph-step-btn" data-morph-act="up" ${idx === 0 ? 'disabled' : ''}>↑</button>
                    <button type="button" class="morph-step-btn" data-morph-act="down" ${idx === this._morphStack.length - 1 ? 'disabled' : ''}>↓</button>
                    <button type="button" class="morph-step-btn danger" data-morph-act="del">×</button>
                </div>
            `;
        }).join('');

        listEl.querySelectorAll<HTMLElement>('.morph-stack-item').forEach((row) => {
            const id = row.getAttribute('data-morph-id');
            const idx = this._morphStack.findIndex((s) => s.id === id);
            if (idx < 0) return;
            row.querySelector('.morph-step-enabled')?.addEventListener('change', (e) => {
                this._morphStack[idx].enabled = (e.target as HTMLInputElement).checked;
                this._refreshMorphStackUI();
            });
            row.querySelector('.morph-step-mode')?.addEventListener('change', (e) => {
                this._morphStack[idx].mode = (e.target as HTMLSelectElement).value as TMorphStepMode;
            });
            row.querySelector('.morph-step-passes')?.addEventListener('change', (e) => {
                const v = parseInt((e.target as HTMLInputElement).value, 10);
                this._morphStack[idx].passes = Number.isFinite(v) ? Math.max(1, Math.min(3, v)) : 1;
            });
            row.querySelector('[data-morph-act="up"]')?.addEventListener('click', () => {
                if (idx <= 0) return;
                const tmp = this._morphStack[idx - 1];
                this._morphStack[idx - 1] = this._morphStack[idx];
                this._morphStack[idx] = tmp;
                this._refreshMorphStackUI();
            });
            row.querySelector('[data-morph-act="down"]')?.addEventListener('click', () => {
                if (idx >= this._morphStack.length - 1) return;
                const tmp = this._morphStack[idx + 1];
                this._morphStack[idx + 1] = this._morphStack[idx];
                this._morphStack[idx] = tmp;
                this._refreshMorphStackUI();
            });
            row.querySelector('[data-morph-act="del"]')?.addEventListener('click', () => {
                this._morphStack.splice(idx, 1);
                this._refreshMorphStackUI();
            });
        });
    }

    private _registerAssignToneToolsEvents(): void {
        if (typeof document === 'undefined') return;
        document.getElementById('assign-grayscale-preview-btn')?.addEventListener('click', () => {
            const on = Renderer.Get.toggleGrayscaleMode();
            this._hideColorChartInspector();
            if (on) {
                this._setMonochromePanelOpen(false);
            }
            this._syncAssignToneToolsUI();
        });
        document.getElementById('assign-mono-pattern-btn')?.addEventListener('click', () => {
            if (!Renderer.Get.isMonochromeEnabled()) {
                Renderer.Get.toggleMonochromeMode();
            }
            this._setMonochromePanelOpen(!this._isMonochromePanelOpen);
            this._syncAssignToneToolsUI();
        });
        this._syncAssignToneToolsUI();
    }

    private _syncAssignToneToolsUI(): void {
        if (typeof document === 'undefined') return;
        const algo = this._ui.assign.components.blockSelectionAlgorithm.getValue();
        const isDichrome = algo === 'dichrome' || algo === 'dichrome-dither';
        const isMono = algo === 'monochrome';
        const row = document.getElementById('assign-algo-tone-tools');
        if (row) {
            row.classList.toggle('hide', !(isDichrome || isMono));
        }
        const grayBtn = document.getElementById('assign-grayscale-preview-btn');
        if (grayBtn) {
            const active = Renderer.Get.isGrayscaleEnabled();
            grayBtn.classList.toggle('active', active);
            grayBtn.setAttribute('aria-pressed', String(active));
            grayBtn.textContent = LOC('toolbar.grayscale_mode');
        }
        const patBtn = document.getElementById('assign-mono-pattern-btn');
        if (patBtn) {
            patBtn.classList.toggle('hide', !isMono);
            patBtn.classList.toggle('active', this._isMonochromePanelOpen && Renderer.Get.isMonochromeEnabled());
            patBtn.textContent = LOC('toolbar.monochrome_pattern_btn');
        }
    }

    private _updateVoxeliseControls(groupEnabled: boolean) {
        const components = this._ui.voxelise.components;
        const algo = components.voxeliser.getValue();

        const isSdf = algo === 'sdf-shell';
        components.surfaceRadius.setEnabled(groupEnabled && isSdf, false);
        components.surfaceRadius.setVisible(isSdf);

        const isSupersample = algo === 'supersample-grid';
        components.coverageThreshold.setEnabled(groupEnabled && isSupersample, false);
        components.coverageThreshold.setVisible(isSupersample);

        const hollowOn = components.hollow.getValue();
        components.wallThickness.setEnabled(groupEnabled && hollowOn, false);
        components.wallThickness.setVisible(hollowOn);

        const islandsOn = components.removeFloatingIslands.getValue();
        components.minIslandSize.setEnabled(groupEnabled && islandsOn, false);
        components.minIslandSize.setVisible(islandsOn);

        const plinthOn = components.addBasePlinth.getValue();
        components.plinthRadius.setEnabled(groupEnabled && plinthOn, false);
        components.plinthRadius.setVisible(plinthOn);
        components.plinthThickness.setEnabled(groupEnabled && plinthOn, false);
        components.plinthThickness.setVisible(plinthOn);
        components.plinthEmbed.setEnabled(groupEnabled && plinthOn, false);
        components.plinthEmbed.setVisible(plinthOn);

        // Strict compatibility for slab-stair mesh format without switching non-slab choices
        const isSlabStair = algo === 'slab-stair';
        const assignAlgoCombo = this._ui.assign.components.blockSelectionAlgorithm;
        for (const payload of assignAlgoCombo.getItemPayloads()) {
            assignAlgoCombo.setOptionEnabledByPayload(payload, isSlabStair ? payload === 'slab-stair' : payload !== 'slab-stair');
        }
        const currentAssign = assignAlgoCombo.getValue();
        if (isSlabStair && currentAssign !== 'slab-stair') {
            this._savedNonSlabStairAlgorithm = currentAssign;
            assignAlgoCombo.setValue('slab-stair');
        } else if (!isSlabStair && currentAssign === 'slab-stair') {
            assignAlgoCombo.setValue(this._savedNonSlabStairAlgorithm ?? 'ciede2000');
        }
    }

    /**
     * Show and enable ONLY the controls relevant to the selected block selection algorithm.
     * Changing options or switching algorithms never silently mutates unrelated settings.
     */
    private _updateBlockSelectionControls(blockSelectionAlgorithm: TBlockSelectionAlgorithm, groupEnabled: boolean) {
        if (this._isUpdatingBlockSelectionControls) {
            return;
        }
        this._isUpdatingBlockSelectionControls = true;
        try {
            const components = this._ui.assign.components;
            const voxelAlgo = this._ui.voxelise.components.voxeliser.getValue();
            if (voxelAlgo === 'slab-stair' && blockSelectionAlgorithm !== 'slab-stair') {
                components.blockSelectionAlgorithm.setValue('slab-stair');
                return;
            }
            if (voxelAlgo !== 'slab-stair' && blockSelectionAlgorithm === 'slab-stair') {
                components.blockSelectionAlgorithm.setValue(this._savedNonSlabStairAlgorithm ?? 'ciede2000');
                return;
            }

            const controlState = computeAssignControlState({
                algorithm: blockSelectionAlgorithm,
                groupEnabled,
                autoAssignEnabled: this._autoAssignEnabled,
                requestedCalculateLighting: components.calculateLighting.getValue(),
            });

            if (!controlState.isWeightedAlgo) {
                this.cancelAutoAssign();
            }

            // Keep viewport halftone preview cleanly synced when user picks monochrome algorithm
            if (blockSelectionAlgorithm === 'monochrome' && !Renderer.Get.isMonochromeEnabled()) {
                Renderer.Get.toggleMonochromeMode();
            } else if (blockSelectionAlgorithm !== 'monochrome' && Renderer.Get.isMonochromeEnabled()) {
                Renderer.Get.toggleMonochromeMode();
                this._setMonochromePanelOpen(false);
            }

            const vis = computeDichromeControlVisibility(blockSelectionAlgorithm, false);
            const hasColourAssignment = vis.showStandardAssignOptions;
            const ditheringEnabled = hasColourAssignment && components.dithering.getValue() !== 'off';
            const blockFilterEnabled = hasColourAssignment && components.blockFilter.getValue();
            const styleActive = vis.showColourGrading && components.colourStyle.getValue() !== 'none';
            const lightingEnabled = controlState.effectiveCalculateLighting;

            components.blockSelectionAlgorithm.setEnabled(groupEnabled, false);
            components.blockSelectionAlgorithm.setVisible(true);

            components.dichromeThresholdMode.setEnabled(groupEnabled && vis.showThresholdMode, false);
            components.dichromeThresholdMode.setVisible(vis.showThresholdMode);
            components.dichromeMonoBlocks.setEnabled(groupEnabled && vis.showStrictBlackWhiteBlocks, false);
            components.dichromeMonoBlocks.setVisible(vis.showStrictBlackWhiteBlocks);

            (components.blockPalette as PaletteComponent).setSlabStairMode(blockSelectionAlgorithm === 'slab-stair');
            components.blockPalette.setEnabled(groupEnabled && vis.showStandardPalette, false);
            components.blockPalette.setVisible(vis.showStandardPalette);
            components.dichromePalette.setEnabled(groupEnabled && vis.showMultiTonePalette, false);
            components.dichromePalette.setVisible(vis.showMultiTonePalette);

            components.dichromeToneBias.setEnabled(groupEnabled && vis.showToneDiagram, false);
            components.dichromeToneBias.setVisible(vis.showToneDiagram);

            components.colourStyle.setEnabled(groupEnabled && vis.showColourGrading, false);
            components.colourStyle.setVisible(vis.showColourGrading);
            components.colourStyleStrength.setEnabled(groupEnabled && styleActive, false);
            components.colourStyleStrength.setVisible(styleActive);

            components.placeholder.setVisible(vis.showAdvancedPlaceholder);

            components.materialFilter.setEnabled(groupEnabled && hasColourAssignment, false);
            components.materialFilter.setVisible(hasColourAssignment);

            const showDitherMag = ditheringEnabled || vis.isDichromeDither;
            components.dithering.setEnabled(groupEnabled && hasColourAssignment, false);
            components.dithering.setVisible(hasColourAssignment);
            components.ditheringMagnitude.setEnabled(groupEnabled && showDitherMag, false);
            components.ditheringMagnitude.setVisible(showDitherMag);

            components.blockFilter.setEnabled(groupEnabled && hasColourAssignment, false);
            components.blockFilter.setVisible(hasColourAssignment);
            components.blockFilterThreshold.setEnabled(groupEnabled && blockFilterEnabled, false);
            components.blockFilterThreshold.setVisible(blockFilterEnabled);

            components.colourAccuracy.setEnabled(groupEnabled && hasColourAssignment, false);
            components.colourAccuracy.setVisible(hasColourAssignment);
            components.contextualAveraging.setEnabled(groupEnabled && hasColourAssignment, false);
            components.contextualAveraging.setVisible(hasColourAssignment);
            components.errorWeight.setEnabled(groupEnabled && hasColourAssignment, false);
            components.errorWeight.setVisible(hasColourAssignment);

            components.brightnessOffset.setEnabled(groupEnabled && vis.showColourGrading, false);
            components.brightnessOffset.setVisible(vis.showColourGrading);
            components.saturationOffset.setEnabled(groupEnabled && hasColourAssignment, false);
            components.saturationOffset.setVisible(hasColourAssignment);
            components.contrastOffset.setEnabled(groupEnabled && vis.showColourGrading, false);
            components.contrastOffset.setVisible(vis.showColourGrading);
            components.temperatureOffset.setEnabled(groupEnabled && hasColourAssignment, false);
            components.temperatureOffset.setVisible(hasColourAssignment);
            components.maxBlockTypes.setEnabled(groupEnabled && hasColourAssignment, false);
            components.maxBlockTypes.setVisible(hasColourAssignment);

            components.textureAtlas.setEnabled(groupEnabled && hasColourAssignment, false);
            components.textureAtlas.setVisible(hasColourAssignment);
            components.fallable.setEnabled(groupEnabled && hasColourAssignment, false);
            components.fallable.setVisible(hasColourAssignment);

            components.calculateLighting.setEnabled(controlState.calculateLightingEnabled, false);

            components.lightThreshold.setEnabled(groupEnabled && lightingEnabled, false);
            components.lightThreshold.setVisible(lightingEnabled);
            components.lightingPlacement.setEnabled(groupEnabled && lightingEnabled, false);
            components.lightingPlacement.setVisible(lightingEnabled);
            components.lightingScope.setEnabled(groupEnabled && lightingEnabled, false);
            components.lightingScope.setVisible(lightingEnabled);
            components.lightingLightBlock.setEnabled(groupEnabled && lightingEnabled, false);
            components.lightingLightBlock.setVisible(lightingEnabled);

            this._syncAssignToneToolsUI();
            this._syncAssignFooterUI(controlState);
        } finally {
            this._isUpdatingBlockSelectionControls = false;
        }
    }

    /**
     * Util function to get the `Group` associated with an `EAction`.
     */
    private _getGroup(action: EAction): Group {
        const key = this.uiOrder[action];
        return this._uiDull[key];
    }

    public updateMaterialsAction(materialManager: MaterialMapManager) {
        this.layout.materials.components = {};
        this.layout.materials.componentOrder = [];

        if (materialManager.materials.size == 0) {
            this.layoutDull['materials'].components[`placeholder_element`] = new PlaceholderComponent()
                .setPlaceholderText('materials.components.no_materials_loaded');
            this.layoutDull['materials'].componentOrder.push(`placeholder_element`);
        } else {
            materialManager.materials.forEach((material, materialName) => {
                if (material.type === MaterialType.solid) {
                    this.layoutDull['materials'].components[`mat_${materialName}`] = new SolidMaterialComponent(materialName, material)
                        .setUnlocalisedLabel(materialName)
                        .onChangeTypeDelegate(() => {
                            materialManager.changeMaterialType(materialName, MaterialType.textured);
                            this.updateMaterialsAction(materialManager);
                        });
                } else {
                    this.layoutDull['materials'].components[`mat_${materialName}`] = new TexturedMaterialComponent(materialName, material)
                        .setUnlocalisedLabel(materialName)
                        .onChangeTypeDelegate(() => {
                            materialManager.changeMaterialType(materialName, MaterialType.solid);
                            this.updateMaterialsAction(materialManager);
                        })
                        .onChangeTransparencyTypeDelegate((newTransparency) => {
                            materialManager.changeTransparencyType(materialName, newTransparency);
                            this.updateMaterialsAction(materialManager);
                        });
                }

                this.layoutDull['materials'].componentOrder.push(`mat_${materialName}`);
            });
        }

        this.refreshComponents(EAction.Materials);
    }

    public updateVoxelDimensions(dims: EstimatedDimensions | null, isExact: boolean) {
        (this._ui.voxelise.components.dimensionsReadout as DimensionsReadoutComponent).setDimensions(dims, isExact);
    }

    public updatePreview(summary: PreviewParams.Output) {
        (this._ui.preview.components.blockList as PreviewComponent).updateSummary(summary);
        this.setPreviewAvailable(true);
        this._syncSliceReadout(true);
    }

    public getActivePaletteBlocks(): string[] {
        const algo = this._ui.assign.components.blockSelectionAlgorithm.getValue();
        if (algo === 'dichrome' || algo === 'polychrome') {
            return this._ui.assign.components.dichromePalette.getValue();
        }
        return (this._ui.assign.components.blockPalette as PaletteComponent).getValue().getBlocks();
    }

    public setReplaceCanUndo(canUndo: boolean) {
        (this._ui.preview.components.blockList as PreviewComponent).setCanUndoReplace(canUndo);
    }

    public async replaceBlockInModel(
        sourceBlock: string,
        targetBlock: string,
        options?: {
            scope?: TReplaceScope;
            mode?: TReplaceMode;
            sourceBlocks?: string[];
        },
    ): Promise<boolean> {
        if (!this._appContext) {
            return false;
        }
        return await this._appContext.replaceBlockInMesh(sourceBlock, targetBlock, options);
    }

    public clearPreview() {
        this.setPreviewAvailable(false);
        (this._ui.preview.components.blockList as PreviewComponent).clear();
    }

    public clearPreviewSelection() {
        (this._ui.preview.components.blockList as PreviewComponent).clearSelection();
    }

    public optimizePalette(blockNames: string[], disableUnused = false, modelBlocks: string[] = []): number {
        return (this._ui.assign.components.blockPalette as PaletteComponent).disableBlocks(blockNames, disableUnused, modelBlocks);
    }

    public rollbackToAssign() {
        this.cancelAutoAssign();
        Renderer.Get.clearBlockMesh();
        Renderer.Get.setModelToUse(MeshType.VoxelMesh);
        this.clearPreview();
        this.disable(EAction.Preview);
        this.enable(EAction.Assign);
    }

    private _getCameraSettingsHTML() {
        return `
            <div id="camera-settings-popover" class="camera-settings-popover hide">
                <div class="camera-settings-header" id="camera-settings-header">
                    <span class="camera-settings-title">${LOC('toolbar.camera_settings')}</span>
                    <button type="button" class="camera-settings-close-btn" id="camera-settings-close" title="${LOC('misc.close')}" aria-label="${LOC('misc.close')}">×</button>
                </div>
                <div class="camera-settings-body">
                    <div class="camera-setting-item">
                        <label for="camera-rot-speed">${LOC('toolbar.camera_rotation_speed')}</label>
                        <div class="camera-setting-input-wrapper">
                            <input id="camera-rot-speed" type="number" min="0" step="0.0005" value="${AppConfig.Get.CAMERA_SENSITIVITY_ROTATION.toFixed(4)}" />
                            <button type="button" class="camera-setting-wheel-btn" data-target="camera-rot-speed" title="${LOC('toolbar.camera_speed_wheel_hint', { label: LOC('toolbar.camera_rotation_speed') })}">↕</button>
                        </div>
                    </div>
                    <div class="camera-setting-item">
                        <label for="camera-pan-speed">${LOC('toolbar.camera_pan_speed')}</label>
                        <div class="camera-setting-input-wrapper">
                            <input id="camera-pan-speed" type="number" min="0" step="0.0002" value="${AppConfig.Get.CAMERA_SENSITIVITY_PAN.toFixed(4)}" />
                            <button type="button" class="camera-setting-wheel-btn" data-target="camera-pan-speed" title="${LOC('toolbar.camera_speed_wheel_hint', { label: LOC('toolbar.camera_pan_speed') })}">↕</button>
                        </div>
                    </div>
                    <div class="camera-setting-item">
                        <label for="camera-zoom-speed">${LOC('toolbar.camera_zoom_speed')}</label>
                        <div class="camera-setting-input-wrapper">
                            <input id="camera-zoom-speed" type="number" min="0" step="0.00002" value="${AppConfig.Get.CAMERA_SENSITIVITY_ZOOM.toFixed(5)}" />
                            <button type="button" class="camera-setting-wheel-btn" data-target="camera-zoom-speed" title="${LOC('toolbar.camera_speed_wheel_hint', { label: LOC('toolbar.camera_zoom_speed') })}">↕</button>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }

    private _getPreviewPanelHTML() {
        const group = this._getGroup(EAction.Preview);
        return `
            <div id="preview-panel-popover" class="camera-settings-popover preview-panel-popover hide">
                <div class="camera-settings-header" id="preview-panel-header">
                    <span class="camera-settings-title">${LOC('toolbar.toggle_preview_panel')}</span>
                    <button type="button" class="camera-settings-close-btn" id="preview-panel-close" title="${LOC('misc.close')}" aria-label="${LOC('misc.close')}">×</button>
                </div>
                <div class="camera-settings-body preview-panel-body" id="subcomponents_${group.id}">
                    ${this._getComponentsHTML(group)}
                </div>
            </div>
        `;
    }

    private _registerPreviewPanelEvents() {
        const panel = document.getElementById('preview-panel-popover');
        const header = document.getElementById('preview-panel-header');
        const closeBtn = document.getElementById('preview-panel-close');

        (this._ui.preview.components.blockList as PreviewComponent).setOnTabChanged(() => {
            this._syncPreviewPanelToolbarState();
        });

        if (closeBtn) {
            closeBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this._setPreviewPanelOpen(false);
            });
        }

        // Keep the preview panel position between visits, like camera settings.
        if (panel && header) {
            try {
                const saved = localStorage.getItem('preview_panel_pos');
                if (saved) {
                    const parsed = JSON.parse(saved);
                    if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
                        const panelWidth = panel.offsetWidth || 420;
                        const panelHeight = panel.offsetHeight || 240;
                        const clampedX = Math.max(10, Math.min(window.innerWidth - panelWidth - 10, parsed.x));
                        const clampedY = Math.max(10, Math.min(window.innerHeight - panelHeight - 10, parsed.y));
                        this._previewPanelPos = { x: clampedX, y: clampedY };
                        panel.style.left = `${clampedX}px`;
                        panel.style.top = `${clampedY}px`;
                        panel.style.right = 'auto';
                    }
                }
            } catch (_) {}

            header.addEventListener('mousedown', (e: MouseEvent) => {
                if ((e.target as HTMLElement).closest('.camera-settings-close-btn')) return;
                if (e.button !== 0) return;
                e.preventDefault();

                const rect = panel.getBoundingClientRect();
                const offsetX = e.clientX - rect.left;
                const offsetY = e.clientY - rect.top;

                header.classList.add('grabbing');
                document.body.style.userSelect = 'none';

                const onMouseMove = (moveEvent: MouseEvent) => {
                    const panelWidth = panel.offsetWidth || 420;
                    const panelHeight = panel.offsetHeight || 240;
                    const rawX = moveEvent.clientX - offsetX;
                    const rawY = moveEvent.clientY - offsetY;

                    const clampedX = Math.max(10, Math.min(window.innerWidth - panelWidth - 10, rawX));
                    const clampedY = Math.max(10, Math.min(window.innerHeight - panelHeight - 10, rawY));

                    panel.style.left = `${clampedX}px`;
                    panel.style.top = `${clampedY}px`;
                    panel.style.right = 'auto';

                    this._previewPanelPos = { x: clampedX, y: clampedY };
                    try {
                        localStorage.setItem('preview_panel_pos', JSON.stringify(this._previewPanelPos));
                    } catch (_) {}
                };

                const onMouseUp = () => {
                    header.classList.remove('grabbing');
                    document.body.style.userSelect = '';
                    window.removeEventListener('mousemove', onMouseMove);
                    window.removeEventListener('mouseup', onMouseUp);
                };

                window.addEventListener('mousemove', onMouseMove);
                window.addEventListener('mouseup', onMouseUp);
            });
        }
    }

    private _registerCameraSettingsEvents() {
        const panel = document.getElementById('camera-settings-popover');
        const header = document.getElementById('camera-settings-header');
        const closeBtn = document.getElementById('camera-settings-close');

        if (closeBtn) {
            closeBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this._toggleCameraSettings();
            });
        }

        // Draggable window with persistent position
        if (panel && header) {
            try {
                const saved = localStorage.getItem('camera_settings_pos');
                if (saved) {
                    const parsed = JSON.parse(saved);
                    if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
                        const panelWidth = panel.offsetWidth || 250;
                        const panelHeight = panel.offsetHeight || 180;
                        const clampedX = Math.max(10, Math.min(window.innerWidth - panelWidth - 10, parsed.x));
                        const clampedY = Math.max(10, Math.min(window.innerHeight - panelHeight - 10, parsed.y));
                        this._cameraSettingsPos = { x: clampedX, y: clampedY };
                        panel.style.left = `${clampedX}px`;
                        panel.style.top = `${clampedY}px`;
                        panel.style.right = 'auto';
                    }
                }
            } catch (_) {}

            header.addEventListener('mousedown', (e: MouseEvent) => {
                if ((e.target as HTMLElement).closest('.camera-settings-close-btn')) return;
                if (e.button !== 0) return;
                e.preventDefault();

                const rect = panel.getBoundingClientRect();
                const offsetX = e.clientX - rect.left;
                const offsetY = e.clientY - rect.top;

                header.classList.add('grabbing');
                document.body.style.userSelect = 'none';

                const onMouseMove = (moveEvent: MouseEvent) => {
                    const panelWidth = panel.offsetWidth || 250;
                    const panelHeight = panel.offsetHeight || 180;
                    const rawX = moveEvent.clientX - offsetX;
                    const rawY = moveEvent.clientY - offsetY;

                    const clampedX = Math.max(10, Math.min(window.innerWidth - panelWidth - 10, rawX));
                    const clampedY = Math.max(10, Math.min(window.innerHeight - panelHeight - 10, rawY));

                    panel.style.left = `${clampedX}px`;
                    panel.style.top = `${clampedY}px`;
                    panel.style.right = 'auto';

                    this._cameraSettingsPos = { x: clampedX, y: clampedY };
                    try {
                        localStorage.setItem('camera_settings_pos', JSON.stringify(this._cameraSettingsPos));
                    } catch (_) {}
                };

                const onMouseUp = () => {
                    header.classList.remove('grabbing');
                    document.body.style.userSelect = '';
                    window.removeEventListener('mousemove', onMouseMove);
                    window.removeEventListener('mouseup', onMouseUp);
                };

                window.addEventListener('mousemove', onMouseMove);
                window.addEventListener('mouseup', onMouseUp);
            });
        }

        const setupControl = (
            inputId: string,
            step: number,
            decimals: number,
            getter: () => number,
            setter: (v: number) => void,
        ) => {
            const input = document.getElementById(inputId) as HTMLInputElement | null;
            if (!input) return;

            const applyVal = (val: number) => {
                const clamped = Math.max(0, val);
                setter(clamped);
                input.value = clamped.toFixed(decimals);
            };

            input.addEventListener('input', () => {
                const parsed = parseFloat(input.value);
                if (!isNaN(parsed) && parsed >= 0) {
                    setter(parsed);
                }
            });

            input.addEventListener('change', () => {
                const parsed = parseFloat(input.value);
                if (!isNaN(parsed)) {
                    applyVal(parsed);
                } else {
                    input.value = getter().toFixed(decimals);
                }
            });

            input.addEventListener('wheel', (e: WheelEvent) => {
                e.preventDefault();
                e.stopPropagation();
                const dir = e.deltaY < 0 ? 1 : -1;
                applyVal(getter() + dir * step);
            }, { passive: false });

            const wheelBtn = document.querySelector(`.camera-setting-wheel-btn[data-target="${inputId}"]`) as HTMLButtonElement | null;
            if (wheelBtn) {
                wheelBtn.addEventListener('wheel', (e: WheelEvent) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const dir = e.deltaY < 0 ? 1 : -1;
                    applyVal(getter() + dir * step);
                }, { passive: false });

                wheelBtn.addEventListener('mousedown', (e: MouseEvent) => {
                    e.preventDefault();
                    const startY = e.clientY;
                    const startVal = getter();
                    const onMouseMove = (moveEvent: MouseEvent) => {
                        const dy = startY - moveEvent.clientY;
                        applyVal(startVal + dy * step);
                    };
                    const onMouseUp = () => {
                        window.removeEventListener('mousemove', onMouseMove);
                        window.removeEventListener('mouseup', onMouseUp);
                    };
                    window.addEventListener('mousemove', onMouseMove);
                    window.addEventListener('mouseup', onMouseUp);
                });
            }
        };

        setupControl('camera-rot-speed', 0.0005, 4,
            () => AppConfig.Get.CAMERA_SENSITIVITY_ROTATION,
            (v) => { AppConfig.Get.CAMERA_SENSITIVITY_ROTATION = v; },
        );
        setupControl('camera-pan-speed', 0.0002, 4,
            () => AppConfig.Get.CAMERA_SENSITIVITY_PAN,
            (v) => { AppConfig.Get.CAMERA_SENSITIVITY_PAN = v; },
        );
        setupControl('camera-zoom-speed', 0.00002, 5,
            () => AppConfig.Get.CAMERA_SENSITIVITY_ZOOM,
            (v) => { AppConfig.Get.CAMERA_SENSITIVITY_ZOOM = v; },
        );
    }

    private _getMonochromePatternLabel(
        id: TMonochromePatternId,
        customPatterns?: readonly ICustomMonochromePattern[],
    ): string {
        if (!isBuiltinMonochromePatternId(id)) {
            const custom = (customPatterns ?? loadCustomMonochromePatterns()).find((p) => p.id === id);
            if (custom) {
                return custom.name;
            }
        }
        switch (id as TBuiltinMonochromePatternId) {
            case 'circles': return LOC('toolbar.monochrome_pattern_circles');
            case 'dots': return LOC('toolbar.monochrome_pattern_dots');
            case 'stripes': return LOC('toolbar.monochrome_pattern_stripes');
            case 'hstripes': return LOC('toolbar.monochrome_pattern_hstripes');
            case 'vstripes': return LOC('toolbar.monochrome_pattern_vstripes');
            case 'crosshatch': return LOC('toolbar.monochrome_pattern_crosshatch');
            case 'waves': return LOC('toolbar.monochrome_pattern_waves');
            case 'diamonds': return LOC('toolbar.monochrome_pattern_diamonds');
            case 'squares': return LOC('toolbar.monochrome_pattern_squares');
            case 'hexagons': return LOC('toolbar.monochrome_pattern_hexagons');
            case 'checker': return LOC('toolbar.monochrome_pattern_checker');
            case 'bricks': return LOC('toolbar.monochrome_pattern_bricks');
            case 'chevron': return LOC('toolbar.monochrome_pattern_chevron');
            case 'rings': return LOC('toolbar.monochrome_pattern_rings');
            case 'plus': return LOC('toolbar.monochrome_pattern_plus');
            case 'noise': return LOC('toolbar.monochrome_pattern_noise');
            case 'bayer4': return LOC('toolbar.monochrome_pattern_bayer4');
            case 'spiral': return LOC('toolbar.monochrome_pattern_spiral');
            case 'weave': return LOC('toolbar.monochrome_pattern_weave');
            case 'scales': return LOC('toolbar.monochrome_pattern_scales');
            case 'triangles': return LOC('toolbar.monochrome_pattern_triangles');
            case 'starburst': return LOC('toolbar.monochrome_pattern_starburst');
            case 'plaid': return LOC('toolbar.monochrome_pattern_plaid');
            case 'woodgrain': return LOC('toolbar.monochrome_pattern_woodgrain');
            case 'stipple': return LOC('toolbar.monochrome_pattern_stipple');
            case 'zigzag_v': return LOC('toolbar.monochrome_pattern_zigzag_v');
            case 'concentric_sq': return LOC('toolbar.monochrome_pattern_concentric_sq');
            case 'radial_rays': return LOC('toolbar.monochrome_pattern_radial_rays');
            case 'polka_inv': return LOC('toolbar.monochrome_pattern_polka_inv');
            case 'ripple_xy': return LOC('toolbar.monochrome_pattern_ripple_xy');
            case 'truchet': return LOC('toolbar.monochrome_pattern_truchet');
            case 'halftone_soft': return LOC('toolbar.monochrome_pattern_halftone_soft');
            default: return String(id);
        }
    }

    private _escapeMonoHTML(val: string): string {
        return val
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    private _renderMonoPatternGridHTML(customPatterns: readonly ICustomMonochromePattern[]): string {
        const activePattern = Renderer.Get.getMonochromePattern();
        const saveTitle = this._escapeMonoHTML(LOC('toolbar.monochrome_save_card_tooltip'));
        const delTitle = this._escapeMonoHTML(LOC('toolbar.monochrome_delete_card_tooltip'));

        const builtinHTML = MONOCHROME_PATTERN_SPECS.map((spec) => {
            const label = this._escapeMonoHTML(this._getMonochromePatternLabel(spec.id, customPatterns));
            return `
                <div class="mono-pattern-card-wrap">
                    <button type="button" class="mono-pattern-card ${spec.id === activePattern ? 'active' : ''}" data-mono-pattern="${spec.id}">
                        <canvas class="mono-pattern-preview" data-mono-preview="${spec.id}" width="64" height="22"></canvas>
                        <span class="mono-pattern-label">${label}</span>
                    </button>
                    <button type="button" class="mono-card-action mono-card-save" data-mono-save-builtin="${spec.id}" title="${saveTitle}" aria-label="${saveTitle}">+</button>
                </div>
            `;
        }).join('');

        const customHTML = customPatterns.map((custom) => {
            const safeId = this._escapeMonoHTML(custom.id);
            const label = this._escapeMonoHTML(custom.name);
            return `
                <div class="mono-pattern-card-wrap is-custom">
                    <button type="button" class="mono-pattern-card ${custom.id === activePattern ? 'active' : ''}" data-mono-pattern="${safeId}">
                        <canvas class="mono-pattern-preview" data-mono-preview="${safeId}" width="64" height="22"></canvas>
                        <span class="mono-pattern-label">${label}</span>
                    </button>
                    <button type="button" class="mono-card-action mono-card-delete" data-mono-delete="${safeId}" title="${delTitle}" aria-label="${delTitle}">×</button>
                </div>
            `;
        }).join('');

        return builtinHTML + customHTML;
    }

    private _getMonochromePopoverHTML(): string {
        const customPatterns = loadCustomMonochromePatterns();
        const activeScale = Renderer.Get.getMonochromeScale();
        const activeAngle = Renderer.Get.getMonochromeRotation();
        const activeContrast = Renderer.Get.getMonochromeContrast();
        const activeBrightness = Renderer.Get.getMonochromeBrightness();
        const activeProj = Renderer.Get.getMonochromeProjection();
        const patternCardsHTML = this._renderMonoPatternGridHTML(customPatterns);

        const projButtons: Array<{ id: TMonochromeProjection; key: 'monochrome_proj_auto' | 'monochrome_proj_xy' | 'monochrome_proj_xz' | 'monochrome_proj_zy' }> = [
            { id: 'auto', key: 'monochrome_proj_auto' },
            { id: 'xy', key: 'monochrome_proj_xy' },
            { id: 'xz', key: 'monochrome_proj_xz' },
            { id: 'zy', key: 'monochrome_proj_zy' },
        ];
        const projButtonsHTML = projButtons.map((item) => `
            <button type="button" class="mono-proj-btn ${item.id === activeProj ? 'active' : ''}" data-mono-proj="${item.id}" id="mono-proj-${item.id}">${LOC(`toolbar.${item.key}`)}</button>
        `).join('');

        const brightnessPrefix = activeBrightness > 0.001 ? '+' : '';
        const countText = LOC('toolbar.monochrome_patterns_count', {
            builtin: MONOCHROME_PATTERN_SPECS.length,
            custom: customPatterns.length,
        });

        return `
            <div id="monochrome-pattern-popover" class="camera-settings-popover monochrome-pattern-popover hide">
                <div class="camera-settings-header" id="monochrome-popover-header">
                    <span class="camera-settings-title" id="monochrome-popover-title">${LOC('toolbar.monochrome_panel_title')}</span>
                    <button type="button" class="camera-settings-close-btn" id="monochrome-popover-close" title="${LOC('misc.close')}" aria-label="${LOC('misc.close')}">×</button>
                </div>
                <div class="camera-settings-body monochrome-popover-body">
                    <div class="mono-voxel-note hide" id="monochrome-voxel-note">${LOC('toolbar.monochrome_voxel_note')}</div>
                    <div class="mono-list-toolbar">
                        <span class="mono-patterns-count" id="mono-patterns-count">${this._escapeMonoHTML(countText)}</span>
                        <div class="mono-list-toolbar-actions">
                            <button type="button" class="mono-toolbar-btn" id="mono-save-current-btn" title="${this._escapeMonoHTML(LOC('toolbar.monochrome_save_current_tooltip'))}">${this._escapeMonoHTML(LOC('toolbar.monochrome_save_current_btn'))}</button>
                            <button type="button" class="mono-toolbar-btn mono-toolbar-btn-primary" id="mono-custom-toggle-btn" title="${this._escapeMonoHTML(LOC('toolbar.monochrome_new_custom_tooltip'))}">${this._escapeMonoHTML(LOC('toolbar.monochrome_new_custom_btn'))}</button>
                        </div>
                    </div>
                    <div class="mono-save-bar hide" id="mono-save-bar">
                        <input type="text" class="struct-prop mono-save-name-input" id="mono-save-name-input" maxlength="40" placeholder="${this._escapeMonoHTML(LOC('toolbar.monochrome_save_name_placeholder'))}" />
                        <button type="button" class="mono-toolbar-btn mono-toolbar-btn-primary" id="mono-save-confirm-btn">${this._escapeMonoHTML(LOC('toolbar.monochrome_save_confirm'))}</button>
                        <button type="button" class="mono-toolbar-btn" id="mono-save-cancel-btn">${this._escapeMonoHTML(LOC('toolbar.monochrome_save_cancel'))}</button>
                    </div>
                    <div class="mono-pattern-grid" id="mono-pattern-grid">
                        ${patternCardsHTML}
                    </div>
                    <div class="mono-custom-editor hide" id="mono-custom-editor">
                        <div class="mono-custom-header">
                            <span class="mono-custom-title" id="mono-custom-title">${this._escapeMonoHTML(LOC('toolbar.monochrome_custom_title'))}</span>
                        </div>
                        <div class="mono-custom-top-row">
                            <input type="text" class="struct-prop mono-custom-name-input" id="mono-custom-name-input" maxlength="40" placeholder="${this._escapeMonoHTML(LOC('toolbar.monochrome_custom_name_placeholder'))}" />
                            <div class="mono-grid-size-group">
                                <button type="button" class="mono-toolbar-btn active" data-mono-grid-size="8">8×8</button>
                                <button type="button" class="mono-toolbar-btn" data-mono-grid-size="16">16×16</button>
                            </div>
                            <label class="mono-custom-nearest-label">
                                <input type="checkbox" id="mono-custom-nearest-cb" checked />
                                <span id="mono-custom-nearest-text">${this._escapeMonoHTML(LOC('toolbar.monochrome_custom_nearest'))}</span>
                            </label>
                        </div>
                        <div class="mono-custom-tpl-row">
                            <button type="button" class="mono-toolbar-btn" id="mono-tpl-active">${this._escapeMonoHTML(LOC('toolbar.monochrome_custom_from_active'))}</button>
                            <button type="button" class="mono-toolbar-btn" data-mono-tpl="checker">${this._escapeMonoHTML(LOC('toolbar.monochrome_custom_tpl_checker'))}</button>
                            <button type="button" class="mono-toolbar-btn" data-mono-tpl="gradient">${this._escapeMonoHTML(LOC('toolbar.monochrome_custom_tpl_gradient'))}</button>
                            <button type="button" class="mono-toolbar-btn" data-mono-tpl="bayer">${this._escapeMonoHTML(LOC('toolbar.monochrome_custom_tpl_bayer'))}</button>
                            <button type="button" class="mono-toolbar-btn" data-mono-tpl="noise">${this._escapeMonoHTML(LOC('toolbar.monochrome_custom_tpl_noise'))}</button>
                            <button type="button" class="mono-toolbar-btn" id="mono-tpl-invert">${this._escapeMonoHTML(LOC('toolbar.monochrome_custom_invert'))}</button>
                        </div>
                        <div class="mono-custom-workspace">
                            <canvas class="mono-custom-grid-canvas" id="mono-custom-grid-canvas" width="136" height="136"></canvas>
                            <div class="mono-custom-side">
                                <div class="mono-scale-row">
                                    <div class="mono-control-head">
                                        <label for="mono-custom-brush-range" id="mono-custom-brush-label">${this._escapeMonoHTML(LOC('toolbar.monochrome_custom_brush'))}</label>
                                        <span class="mono-scale-val" id="mono-custom-brush-val">78%</span>
                                    </div>
                                    <div class="mono-scale-input-wrap">
                                        <input type="range" id="mono-custom-brush-range" min="2" max="253" step="1" value="${this._monoCustomBrushByte}" />
                                    </div>
                                </div>
                                <div class="mono-scale-row">
                                    <div class="mono-control-head">
                                        <label for="mono-custom-tile-range" id="mono-custom-tile-label">${this._escapeMonoHTML(LOC('toolbar.monochrome_custom_tile_px'))}</label>
                                        <span class="mono-scale-val" id="mono-custom-tile-val">${this._monoCustomTilePx}px</span>
                                    </div>
                                    <div class="mono-scale-input-wrap">
                                        <input type="range" id="mono-custom-tile-range" min="8" max="40" step="1" value="${this._monoCustomTilePx}" />
                                    </div>
                                </div>
                                <div class="mono-custom-preview-label" id="mono-custom-preview-label">${this._escapeMonoHTML(LOC('toolbar.monochrome_custom_preview'))}</div>
                                <canvas class="mono-custom-preview-canvas" id="mono-custom-preview-canvas" width="144" height="28"></canvas>
                            </div>
                        </div>
                        <div class="mono-custom-footer">
                            <span class="mono-custom-hint" id="mono-custom-hint">${this._escapeMonoHTML(LOC('toolbar.monochrome_custom_hint'))}</span>
                            <div class="mono-custom-footer-actions">
                                <button type="button" class="mono-toolbar-btn mono-toolbar-btn-primary" id="mono-custom-add-btn">${this._escapeMonoHTML(LOC('toolbar.monochrome_custom_add_save'))}</button>
                                <button type="button" class="mono-toolbar-btn" id="mono-custom-cancel-btn">${this._escapeMonoHTML(LOC('toolbar.monochrome_save_cancel'))}</button>
                            </div>
                        </div>
                    </div>
                    <div class="mono-controls-grid">
                        <div class="mono-scale-row">
                            <div class="mono-control-head">
                                <label for="mono-pattern-scale-range" id="mono-pattern-scale-label">${LOC('toolbar.monochrome_pattern_scale')}</label>
                                <span class="mono-scale-val" id="mono-pattern-scale-val">${activeScale.toFixed(2)}×</span>
                            </div>
                            <div class="mono-scale-input-wrap">
                                <input type="range" id="mono-pattern-scale-range" min="${MONOCHROME_PARAM_RANGES.scale.min}" max="${MONOCHROME_PARAM_RANGES.scale.max}" step="${MONOCHROME_PARAM_RANGES.scale.step}" value="${activeScale.toFixed(2)}" />
                            </div>
                        </div>
                        <div class="mono-scale-row">
                            <div class="mono-control-head">
                                <label for="mono-pattern-angle-range" id="mono-pattern-angle-label">${LOC('toolbar.monochrome_pattern_angle')}</label>
                                <span class="mono-scale-val" id="mono-pattern-angle-val">${Math.round(activeAngle)}°</span>
                            </div>
                            <div class="mono-scale-input-wrap">
                                <input type="range" id="mono-pattern-angle-range" min="${MONOCHROME_PARAM_RANGES.rotationDeg.min}" max="${MONOCHROME_PARAM_RANGES.rotationDeg.max}" step="${MONOCHROME_PARAM_RANGES.rotationDeg.step}" value="${Math.round(activeAngle)}" />
                            </div>
                        </div>
                        <div class="mono-scale-row">
                            <div class="mono-control-head">
                                <label for="mono-contrast-range" id="mono-contrast-label">${LOC('toolbar.monochrome_contrast')}</label>
                                <span class="mono-scale-val" id="mono-contrast-val">${activeContrast.toFixed(2)}×</span>
                            </div>
                            <div class="mono-scale-input-wrap">
                                <input type="range" id="mono-contrast-range" min="${MONOCHROME_PARAM_RANGES.contrast.min}" max="${MONOCHROME_PARAM_RANGES.contrast.max}" step="${MONOCHROME_PARAM_RANGES.contrast.step}" value="${activeContrast.toFixed(2)}" />
                            </div>
                        </div>
                        <div class="mono-scale-row">
                            <div class="mono-control-head">
                                <label for="mono-brightness-range" id="mono-brightness-label">${LOC('toolbar.monochrome_brightness')}</label>
                                <span class="mono-scale-val" id="mono-brightness-val">${brightnessPrefix}${activeBrightness.toFixed(2)}</span>
                            </div>
                            <div class="mono-scale-input-wrap">
                                <input type="range" id="mono-brightness-range" min="${MONOCHROME_PARAM_RANGES.brightness.min}" max="${MONOCHROME_PARAM_RANGES.brightness.max}" step="${MONOCHROME_PARAM_RANGES.brightness.step}" value="${activeBrightness.toFixed(2)}" />
                            </div>
                        </div>
                    </div>
                    <div class="mono-proj-row">
                        <span class="mono-proj-label" id="mono-projection-label">${LOC('toolbar.monochrome_projection')}</span>
                        <div class="mono-proj-group" id="mono-projection-group">
                            ${projButtonsHTML}
                        </div>
                        <button type="button" class="mono-reset-btn" id="mono-reset-btn">${LOC('toolbar.monochrome_reset')}</button>
                    </div>
                </div>
            </div>
        `;
    }

    private _renderMonochromePatternPreviews(customPatterns?: readonly ICustomMonochromePattern[]): void {
        if (typeof document === 'undefined') {
            return;
        }
        const patterns = customPatterns ?? loadCustomMonochromePatterns();
        document.querySelectorAll<HTMLCanvasElement>('canvas[data-mono-preview]').forEach((canvas) => {
            const patternId = canvas.dataset.monoPreview as TMonochromePatternId | undefined;
            if (!patternId) return;
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            const rgba = renderPatternPreviewPixels(patternId, canvas.width, canvas.height, patterns);
            const imgData = new ImageData(new Uint8ClampedArray(rgba), canvas.width, canvas.height);
            ctx.putImageData(imgData, 0, 0);
        });
    }

    private _renderCustomMonoEditorCanvases(): void {
        if (typeof document === 'undefined') return;
        const gridCanvas = document.getElementById('mono-custom-grid-canvas') as HTMLCanvasElement | null;
        const size = this._monoCustomGridSize;
        if (gridCanvas) {
            const ctx = gridCanvas.getContext('2d');
            if (ctx) {
                const w = gridCanvas.width;
                const h = gridCanvas.height;
                const cellW = w / size;
                const cellH = h / size;
                ctx.clearRect(0, 0, w, h);
                for (let y = 0; y < size; ++y) {
                    for (let x = 0; x < size; ++x) {
                        const v = clampThresholdByte(this._monoCustomGrid[y * size + x] ?? 128);
                        ctx.fillStyle = `rgb(${v},${v},${v})`;
                        ctx.fillRect(Math.floor(x * cellW), Math.floor(y * cellH), Math.ceil(cellW), Math.ceil(cellH));
                    }
                }
                ctx.strokeStyle = 'rgba(120, 140, 170, 0.35)';
                ctx.lineWidth = 1;
                for (let i = 1; i < size; ++i) {
                    const gx = Math.round(i * cellW) + 0.5;
                    const gy = Math.round(i * cellH) + 0.5;
                    ctx.beginPath();
                    ctx.moveTo(gx, 0);
                    ctx.lineTo(gx, h);
                    ctx.stroke();
                    ctx.beginPath();
                    ctx.moveTo(0, gy);
                    ctx.lineTo(w, gy);
                    ctx.stroke();
                }
            }
        }

        const prevCanvas = document.getElementById('mono-custom-preview-canvas') as HTMLCanvasElement | null;
        if (prevCanvas) {
            const ctx = prevCanvas.getContext('2d');
            if (ctx) {
                const pw = prevCanvas.width;
                const ph = prevCanvas.height;
                const out = new Uint8ClampedArray(pw * ph * 4);
                const tilePx = Math.max(8, Math.min(28, Math.round(this._monoCustomTilePx * 0.7)));
                for (let py = 0; py < ph; ++py) {
                    const ty = Math.floor(((py / tilePx) - Math.floor(py / tilePx)) * size) % size;
                    for (let px = 0; px < pw; ++px) {
                        const tx = Math.floor(((px / tilePx) - Math.floor(px / tilePx)) * size) % size;
                        const luma = pw > 1 ? px / (pw - 1) : 0.5;
                        const thresh = (this._monoCustomGrid[ty * size + tx] ?? 128) / 255;
                        const bw = luma <= 0.01 ? 0 : (luma >= 0.99 ? 255 : (luma > thresh ? 255 : 0));
                        const o = (py * pw + px) * 4;
                        out[o] = bw;
                        out[o + 1] = bw;
                        out[o + 2] = bw;
                        out[o + 3] = 255;
                    }
                }
                ctx.putImageData(new ImageData(out, pw, ph), 0, 0);
            }
        }
    }

    private _refreshMonoPatternGrid(): void {
        if (typeof document === 'undefined') return;
        const gridEl = document.getElementById('mono-pattern-grid');
        const customPatterns = loadCustomMonochromePatterns();
        if (gridEl) {
            gridEl.innerHTML = this._renderMonoPatternGridHTML(customPatterns);
            this._renderMonochromePatternPreviews(customPatterns);
        }
        const countEl = document.getElementById('mono-patterns-count');
        if (countEl) {
            countEl.textContent = LOC('toolbar.monochrome_patterns_count', {
                builtin: MONOCHROME_PATTERN_SPECS.length,
                custom: customPatterns.length,
            });
        }
        this._syncMonochromeToolbarState(true);
    }

    private _openMonoSaveBar(sourceId: TMonochromePatternId): void {
        this._monoSaveSourceId = sourceId;
        const bar = document.getElementById('mono-save-bar');
        const input = document.getElementById('mono-save-name-input') as HTMLInputElement | null;
        if (bar) {
            bar.classList.remove('hide');
        }
        if (input) {
            const customPatterns = loadCustomMonochromePatterns();
            const baseLabel = this._getMonochromePatternLabel(sourceId, customPatterns);
            input.value = `${baseLabel} (${customPatterns.length + 1})`;
            input.focus();
            input.select();
        }
    }

    private _closeMonoSaveBar(): void {
        this._monoSaveSourceId = null;
        const bar = document.getElementById('mono-save-bar');
        const input = document.getElementById('mono-save-name-input') as HTMLInputElement | null;
        if (bar) bar.classList.add('hide');
        if (input) input.value = '';
    }

    private _setMonoCustomEditorOpen(open: boolean): void {
        this._monoCustomEditorOpen = open;
        const editorEl = document.getElementById('mono-custom-editor');
        const toggleBtn = document.getElementById('mono-custom-toggle-btn');
        if (editorEl) {
            editorEl.classList.toggle('hide', !open);
        }
        if (toggleBtn) {
            toggleBtn.classList.toggle('active', open);
        }
        if (open) {
            const nameInput = document.getElementById('mono-custom-name-input') as HTMLInputElement | null;
            if (nameInput && !nameInput.value.trim()) {
                const existing = loadCustomMonochromePatterns();
                nameInput.value = `Custom ${existing.length + 1}`;
            }
            this._renderCustomMonoEditorCanvases();
        }
    }

    private _onMonochromeSettingsChanged(): void {
        const algo = this._ui.assign.components.blockSelectionAlgorithm.getValue();
        if (
            algo === 'monochrome' ||
            (algo === 'dichrome' && this._ui.assign.components.dichromeMonochromeMode.getValue())
        ) {
            this._scheduleAutoAssignIfActive();
        }
    }

    private _setMonochromePanelOpen(isOpen: boolean): void {
        const monoActive = Renderer.Get.isMonochromeEnabled();
        this._isMonochromePanelOpen = isOpen && monoActive;

        const tuneWrap = document.getElementById('toolbar-mono-tune-wrap');
        if (tuneWrap) {
            tuneWrap.classList.toggle('hide', !monoActive);
        }

        const panel = document.getElementById('monochrome-pattern-popover');
        if (panel) {
            panel.classList.toggle('hide', !this._isMonochromePanelOpen);
            if (this._isMonochromePanelOpen) {
                if (this._monochromePanelPos) {
                    panel.style.left = `${this._monochromePanelPos.x}px`;
                    panel.style.top = `${this._monochromePanelPos.y}px`;
                    panel.style.right = 'auto';
                } else {
                    this._positionMonochromePopoverDefault(panel);
                }
            }
        }
        this._syncAssignToneToolsUI();
    }

    private _positionMonochromePopoverDefault(panel: HTMLElement): void {
        if (typeof window === 'undefined') return;
        const anchorEl = document.getElementById('assign-mono-pattern-btn') ??
            document.getElementById('toolbar-monochrome-group');
        const panelWidth = panel.offsetWidth || 412;
        const panelHeight = panel.offsetHeight || 420;

        let left = 440;
        let top = 120;
        if (anchorEl) {
            const rect = anchorEl.getBoundingClientRect();
            left = Math.round(rect.right + 12);
            top = Math.round(rect.top - 48);
        }

        const clampedX = Math.max(10, Math.min(window.innerWidth - panelWidth - 10, left));
        const clampedY = Math.max(10, Math.min(window.innerHeight - panelHeight - 10, top));

        panel.style.left = `${clampedX}px`;
        panel.style.top = `${clampedY}px`;
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
    }

    private _syncMonochromeToolbarState(force = false): void {
        if (typeof document === 'undefined') return;
        const activeMesh = Renderer.Get.getActiveMeshType();
        const monoActive = Renderer.Get.isMonochromeEnabled();
        const proj = Renderer.Get.getMonochromeProjection();
        const nextKey = `${activeMesh}:${monoActive}:${this._isMonochromePanelOpen}:${Renderer.Get.getMonochromePattern()}:${proj}`;
        if (!force && nextKey === this._lastMonoSyncKey) {
            return;
        }
        this._lastMonoSyncKey = nextKey;

        const tuneWrap = document.getElementById('toolbar-mono-tune-wrap');
        if (tuneWrap) {
            tuneWrap.classList.toggle('hide', !monoActive);
        }

        if (!monoActive && this._isMonochromePanelOpen) {
            this._setMonochromePanelOpen(false);
        }

        const voxelNote = document.getElementById('monochrome-voxel-note');
        if (voxelNote) {
            voxelNote.classList.toggle('hide', activeMesh !== MeshType.VoxelMesh);
        }

        const activePattern = Renderer.Get.getMonochromePattern();
        document.querySelectorAll<HTMLButtonElement>('[data-mono-pattern]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.monoPattern === activePattern);
        });

        document.querySelectorAll<HTMLButtonElement>('[data-mono-proj]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.monoProj === proj);
        });

        this._syncMonochromeSliderDisplays();
        this._syncAssignToneToolsUI();
    }

    private _syncMonochromeSliderDisplays(): void {
        if (typeof document === 'undefined') return;
        const scale = Renderer.Get.getMonochromeScale();
        const scaleRange = document.getElementById('mono-pattern-scale-range') as HTMLInputElement | null;
        const scaleVal = document.getElementById('mono-pattern-scale-val');
        if (scaleRange) scaleRange.value = scale.toFixed(2);
        if (scaleVal) scaleVal.textContent = `${scale.toFixed(2)}×`;

        const angle = Renderer.Get.getMonochromeRotation();
        const angleRange = document.getElementById('mono-pattern-angle-range') as HTMLInputElement | null;
        const angleVal = document.getElementById('mono-pattern-angle-val');
        if (angleRange) angleRange.value = String(Math.round(angle));
        if (angleVal) angleVal.textContent = `${Math.round(angle)}°`;

        const contrast = Renderer.Get.getMonochromeContrast();
        const contrastRange = document.getElementById('mono-contrast-range') as HTMLInputElement | null;
        const contrastVal = document.getElementById('mono-contrast-val');
        if (contrastRange) contrastRange.value = contrast.toFixed(2);
        if (contrastVal) contrastVal.textContent = `${contrast.toFixed(2)}×`;

        const brightness = Renderer.Get.getMonochromeBrightness();
        const brightnessRange = document.getElementById('mono-brightness-range') as HTMLInputElement | null;
        const brightnessVal = document.getElementById('mono-brightness-val');
        if (brightnessRange) brightnessRange.value = brightness.toFixed(2);
        if (brightnessVal) brightnessVal.textContent = `${brightness > 0.001 ? '+' : ''}${brightness.toFixed(2)}`;
    }

    private _refreshMonochromePopoverTranslations(): void {
        if (typeof document === 'undefined') return;
        const customPatterns = loadCustomMonochromePatterns();
        const setText = (id: string, text: string) => {
            const el = document.getElementById(id);
            if (el) el.textContent = text;
        };
        setText('monochrome-popover-title', LOC('toolbar.monochrome_panel_title'));
        setText('mono-pattern-scale-label', LOC('toolbar.monochrome_pattern_scale'));
        setText('mono-pattern-angle-label', LOC('toolbar.monochrome_pattern_angle'));
        setText('mono-contrast-label', LOC('toolbar.monochrome_contrast'));
        setText('mono-brightness-label', LOC('toolbar.monochrome_brightness'));
        setText('mono-projection-label', LOC('toolbar.monochrome_projection'));
        setText('mono-proj-auto', LOC('toolbar.monochrome_proj_auto'));
        setText('mono-proj-xy', LOC('toolbar.monochrome_proj_xy'));
        setText('mono-proj-xz', LOC('toolbar.monochrome_proj_xz'));
        setText('mono-proj-zy', LOC('toolbar.monochrome_proj_zy'));
        setText('mono-reset-btn', LOC('toolbar.monochrome_reset'));
        setText('monochrome-voxel-note', LOC('toolbar.monochrome_voxel_note'));
        setText('mono-patterns-count', LOC('toolbar.monochrome_patterns_count', {
            builtin: MONOCHROME_PATTERN_SPECS.length,
            custom: customPatterns.length,
        }));
        setText('mono-save-current-btn', LOC('toolbar.monochrome_save_current_btn'));
        setText('mono-custom-toggle-btn', LOC('toolbar.monochrome_new_custom_btn'));
        setText('mono-save-confirm-btn', LOC('toolbar.monochrome_save_confirm'));
        setText('mono-save-cancel-btn', LOC('toolbar.monochrome_save_cancel'));
        setText('mono-custom-title', LOC('toolbar.monochrome_custom_title'));
        setText('mono-custom-nearest-text', LOC('toolbar.monochrome_custom_nearest'));
        setText('mono-tpl-active', LOC('toolbar.monochrome_custom_from_active'));
        setText('mono-tpl-invert', LOC('toolbar.monochrome_custom_invert'));
        setText('mono-custom-brush-label', LOC('toolbar.monochrome_custom_brush'));
        setText('mono-custom-tile-label', LOC('toolbar.monochrome_custom_tile_px'));
        setText('mono-custom-preview-label', LOC('toolbar.monochrome_custom_preview'));
        setText('mono-custom-hint', LOC('toolbar.monochrome_custom_hint'));
        setText('mono-custom-add-btn', LOC('toolbar.monochrome_custom_add_save'));
        setText('mono-custom-cancel-btn', LOC('toolbar.monochrome_save_cancel'));

        const saveNameInput = document.getElementById('mono-save-name-input') as HTMLInputElement | null;
        if (saveNameInput) saveNameInput.placeholder = LOC('toolbar.monochrome_save_name_placeholder');
        const customNameInput = document.getElementById('mono-custom-name-input') as HTMLInputElement | null;
        if (customNameInput) customNameInput.placeholder = LOC('toolbar.monochrome_custom_name_placeholder');

        const tplKeys: Record<string, 'monochrome_custom_tpl_checker' | 'monochrome_custom_tpl_gradient' | 'monochrome_custom_tpl_bayer' | 'monochrome_custom_tpl_noise'> = {
            checker: 'monochrome_custom_tpl_checker',
            gradient: 'monochrome_custom_tpl_gradient',
            bayer: 'monochrome_custom_tpl_bayer',
            noise: 'monochrome_custom_tpl_noise',
        };
        document.querySelectorAll<HTMLButtonElement>('[data-mono-tpl]').forEach((btn) => {
            const key = btn.dataset.monoTpl ? tplKeys[btn.dataset.monoTpl] : undefined;
            if (key) btn.textContent = LOC(`toolbar.${key}`);
        });

        document.querySelectorAll<HTMLButtonElement>('[data-mono-pattern]').forEach((btn) => {
            const id = btn.dataset.monoPattern as TMonochromePatternId | undefined;
            const labelEl = btn.querySelector('.mono-pattern-label');
            if (id && labelEl) {
                labelEl.textContent = this._getMonochromePatternLabel(id, customPatterns);
            }
        });
    }

    private _registerMonochromePopoverEvents(): void {
        if (typeof document === 'undefined') return;
        this._renderMonochromePatternPreviews();

        const panel = document.getElementById('monochrome-pattern-popover');
        const header = document.getElementById('monochrome-popover-header');
        const closeBtn = document.getElementById('monochrome-popover-close');
        const gridEl = document.getElementById('mono-pattern-grid');

        closeBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            this._setMonochromePanelOpen(false);
            this._syncMonochromeToolbarState(true);
        });

        // Delegate clicks on pattern cards, save-copy buttons on built-in cards, and delete buttons on saved cards
        gridEl?.addEventListener('click', (e: MouseEvent) => {
            const target = e.target as HTMLElement | null;
            if (!target) return;

            const saveBuiltinBtn = target.closest<HTMLButtonElement>('[data-mono-save-builtin]');
            if (saveBuiltinBtn) {
                e.stopPropagation();
                const sourceId = saveBuiltinBtn.dataset.monoSaveBuiltin;
                if (sourceId) {
                    this._openMonoSaveBar(sourceId);
                }
                return;
            }

            const deleteBtn = target.closest<HTMLButtonElement>('[data-mono-delete]');
            if (deleteBtn) {
                e.stopPropagation();
                const delId = deleteBtn.dataset.monoDelete;
                if (!delId) return;
                const existing = loadCustomMonochromePatterns().find((p) => p.id === delId);
                deleteCustomMonochromePattern(delId);
                Renderer.Get.invalidateCustomMonochromeTexture(delId);
                this._refreshMonoPatternGrid();
                this._onMonochromeSettingsChanged();
                if (existing) {
                    AppConsole.info(LOC('toolbar.monochrome_deleted_toast', { name: existing.name }));
                }
                return;
            }

            const card = target.closest<HTMLButtonElement>('[data-mono-pattern]');
            const patternId = card?.dataset.monoPattern;
            if (!patternId) return;
            Renderer.Get.setMonochromePattern(patternId);
            this._syncMonochromeToolbarState(true);
            this._onMonochromeSettingsChanged();
        });

        document.getElementById('mono-save-current-btn')?.addEventListener('click', () => {
            const bar = document.getElementById('mono-save-bar');
            if (bar && !bar.classList.contains('hide')) {
                this._closeMonoSaveBar();
            } else {
                this._openMonoSaveBar(Renderer.Get.getMonochromePattern());
            }
        });

        const confirmSaveCurrent = () => {
            const nameInput = document.getElementById('mono-save-name-input') as HTMLInputElement | null;
            const rawName = nameInput?.value.trim() ?? '';
            if (!rawName) {
                AppConsole.warning(LOC('toolbar.monochrome_save_empty_name'));
                return;
            }
            const sourceId = this._monoSaveSourceId ?? Renderer.Get.getMonochromePattern();
            const customPatterns = loadCustomMonochromePatterns();
            const existingCustom = customPatterns.find((p) => p.id === sourceId);

            const res = saveCustomMonochromePattern({
                name: rawName,
                sourceBuiltinId: isBuiltinMonochromePatternId(sourceId) ? sourceId : existingCustom?.sourceBuiltinId,
                customGrid: existingCustom?.customGrid ? [...existingCustom.customGrid] : undefined,
                size: existingCustom?.size ?? 128,
                nearest: existingCustom?.nearest ?? (sourceId === 'dots' || sourceId === 'bayer4' || sourceId === 'stipple' || sourceId === 'noise'),
                defaultTilePx: existingCustom?.defaultTilePx ?? 18,
                inverted: existingCustom?.inverted ?? false,
                scale: Renderer.Get.getMonochromeScale(),
                rotationDeg: Renderer.Get.getMonochromeRotation(),
                contrast: Renderer.Get.getMonochromeContrast(),
                brightness: Renderer.Get.getMonochromeBrightness(),
                projection: Renderer.Get.getMonochromeProjection(),
            });
            if (res.ok) {
                this._closeMonoSaveBar();
                Renderer.Get.invalidateCustomMonochromeTexture(res.pattern.id);
                Renderer.Get.setMonochromePattern(res.pattern.id);
                this._refreshMonoPatternGrid();
                this._onMonochromeSettingsChanged();
                AppConsole.success(LOC('toolbar.monochrome_saved_toast', { name: res.pattern.name }));
            }
        };

        document.getElementById('mono-save-confirm-btn')?.addEventListener('click', confirmSaveCurrent);
        document.getElementById('mono-save-cancel-btn')?.addEventListener('click', () => {
            this._closeMonoSaveBar();
        });
        document.getElementById('mono-save-name-input')?.addEventListener('keydown', (e: KeyboardEvent) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                confirmSaveCurrent();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                this._closeMonoSaveBar();
            }
        });

        // Custom pattern creator events
        document.getElementById('mono-custom-toggle-btn')?.addEventListener('click', () => {
            this._setMonoCustomEditorOpen(!this._monoCustomEditorOpen);
        });
        document.getElementById('mono-custom-cancel-btn')?.addEventListener('click', () => {
            this._setMonoCustomEditorOpen(false);
        });

        document.querySelectorAll<HTMLButtonElement>('[data-mono-grid-size]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const nextSize = parseInt(btn.dataset.monoGridSize ?? '8', 10);
                if (nextSize !== 8 && nextSize !== 16) return;
                if (nextSize === this._monoCustomGridSize) return;
                const oldSize = this._monoCustomGridSize;
                const oldGrid = this._monoCustomGrid;
                const nextGrid = new Array<number>(nextSize * nextSize);
                for (let y = 0; y < nextSize; ++y) {
                    const sy = Math.min(oldSize - 1, Math.floor((y / nextSize) * oldSize));
                    for (let x = 0; x < nextSize; ++x) {
                        const sx = Math.min(oldSize - 1, Math.floor((x / nextSize) * oldSize));
                        nextGrid[y * nextSize + x] = oldGrid[sy * oldSize + sx] ?? 128;
                    }
                }
                this._monoCustomGridSize = nextSize;
                this._monoCustomGrid = nextGrid;
                document.querySelectorAll<HTMLButtonElement>('[data-mono-grid-size]').forEach((b) => {
                    b.classList.toggle('active', b === btn);
                });
                this._renderCustomMonoEditorCanvases();
            });
        });

        const nearestCb = document.getElementById('mono-custom-nearest-cb') as HTMLInputElement | null;
        nearestCb?.addEventListener('change', () => {
            this._monoCustomNearest = Boolean(nearestCb.checked);
        });

        document.getElementById('mono-tpl-active')?.addEventListener('click', () => {
            const patterns = loadCustomMonochromePatterns();
            this._monoCustomGrid = resamplePatternToGrid(
                Renderer.Get.getMonochromePattern(),
                this._monoCustomGridSize,
                patterns,
            );
            this._renderCustomMonoEditorCanvases();
        });

        document.querySelectorAll<HTMLButtonElement>('[data-mono-tpl]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const kind = btn.dataset.monoTpl as 'checker' | 'gradient' | 'bayer' | 'noise' | undefined;
                if (!kind) return;
                this._monoCustomGrid = generatePresetCustomGrid(kind, this._monoCustomGridSize, Date.now() & 0xffff);
                this._renderCustomMonoEditorCanvases();
            });
        });

        document.getElementById('mono-tpl-invert')?.addEventListener('click', () => {
            this._monoCustomGrid = this._monoCustomGrid.map((v) => clampThresholdByte(255 - v));
            this._renderCustomMonoEditorCanvases();
        });

        const brushRange = document.getElementById('mono-custom-brush-range') as HTMLInputElement | null;
        const brushVal = document.getElementById('mono-custom-brush-val');
        brushRange?.addEventListener('input', () => {
            const v = clampThresholdByte(parseInt(brushRange.value, 10));
            this._monoCustomBrushByte = v;
            if (brushVal) brushVal.textContent = `${Math.round((v / 255) * 100)}%`;
        });

        const tileRange = document.getElementById('mono-custom-tile-range') as HTMLInputElement | null;
        const tileVal = document.getElementById('mono-custom-tile-val');
        tileRange?.addEventListener('input', () => {
            const v = Math.max(8, Math.min(40, parseInt(tileRange.value, 10) || 18));
            this._monoCustomTilePx = v;
            if (tileVal) tileVal.textContent = `${v}px`;
            this._renderCustomMonoEditorCanvases();
        });

        const gridCanvas = document.getElementById('mono-custom-grid-canvas') as HTMLCanvasElement | null;
        if (gridCanvas) {
            let paintMode: 'brush' | 'darken' | null = null;
            const paintAtEvent = (ev: MouseEvent) => {
                if (!paintMode) return;
                const rect = gridCanvas.getBoundingClientRect();
                if (rect.width <= 0 || rect.height <= 0) return;
                const nx = Math.max(0, Math.min(0.9999, (ev.clientX - rect.left) / rect.width));
                const ny = Math.max(0, Math.min(0.9999, (ev.clientY - rect.top) / rect.height));
                const gx = Math.floor(nx * this._monoCustomGridSize);
                const gy = Math.floor(ny * this._monoCustomGridSize);
                const val = paintMode === 'darken' ? 24 : clampThresholdByte(this._monoCustomBrushByte);
                const idx = gy * this._monoCustomGridSize + gx;
                if (this._monoCustomGrid[idx] !== val) {
                    this._monoCustomGrid[idx] = val;
                    this._renderCustomMonoEditorCanvases();
                }
            };
            gridCanvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
            gridCanvas.addEventListener('mousedown', (ev: MouseEvent) => {
                ev.preventDefault();
                paintMode = ev.button === 2 || ev.altKey ? 'darken' : 'brush';
                paintAtEvent(ev);
            });
            window.addEventListener('mousemove', (ev: MouseEvent) => {
                if (paintMode) {
                    paintAtEvent(ev);
                }
            });
            window.addEventListener('mouseup', () => {
                paintMode = null;
            });
        }

        document.getElementById('mono-custom-add-btn')?.addEventListener('click', () => {
            const nameInput = document.getElementById('mono-custom-name-input') as HTMLInputElement | null;
            const rawName = nameInput?.value.trim() ?? '';
            if (!rawName) {
                AppConsole.warning(LOC('toolbar.monochrome_save_empty_name'));
                nameInput?.focus();
                return;
            }
            const res = saveCustomMonochromePattern({
                name: rawName,
                customGrid: [...this._monoCustomGrid],
                size: this._monoCustomGridSize,
                nearest: this._monoCustomNearest,
                defaultTilePx: this._monoCustomTilePx,
            });
            if (res.ok) {
                Renderer.Get.invalidateCustomMonochromeTexture(res.pattern.id);
                Renderer.Get.setMonochromePattern(res.pattern.id, false);
                this._setMonoCustomEditorOpen(false);
                if (nameInput) nameInput.value = '';
                this._refreshMonoPatternGrid();
                this._onMonochromeSettingsChanged();
                AppConsole.success(LOC('toolbar.monochrome_saved_toast', { name: res.pattern.name }));
            }
        });

        document.querySelectorAll<HTMLButtonElement>('[data-mono-proj]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const proj = btn.dataset.monoProj as TMonochromeProjection | undefined;
                if (!proj) return;
                Renderer.Get.setMonochromeProjection(proj);
                this._syncMonochromeToolbarState(true);
                this._onMonochromeSettingsChanged();
            });
        });

        document.getElementById('mono-reset-btn')?.addEventListener('click', () => {
            Renderer.Get.resetMonochromeSettings();
            this._syncMonochromeToolbarState(true);
            this._onMonochromeSettingsChanged();
        });

        const scaleRange = document.getElementById('mono-pattern-scale-range') as HTMLInputElement | null;
        scaleRange?.addEventListener('input', () => {
            const v = parseFloat(scaleRange.value);
            if (!isNaN(v)) {
                Renderer.Get.setMonochromeScale(v);
                this._syncMonochromeSliderDisplays();
                this._onMonochromeSettingsChanged();
            }
        });

        const angleRange = document.getElementById('mono-pattern-angle-range') as HTMLInputElement | null;
        angleRange?.addEventListener('input', () => {
            const v = parseFloat(angleRange.value);
            if (!isNaN(v)) {
                Renderer.Get.setMonochromeRotation(v);
                this._syncMonochromeSliderDisplays();
                this._onMonochromeSettingsChanged();
            }
        });

        const contrastRange = document.getElementById('mono-contrast-range') as HTMLInputElement | null;
        contrastRange?.addEventListener('input', () => {
            const v = parseFloat(contrastRange.value);
            if (!isNaN(v)) {
                Renderer.Get.setMonochromeContrast(v);
                this._syncMonochromeSliderDisplays();
                this._onMonochromeSettingsChanged();
            }
        });

        const brightnessRange = document.getElementById('mono-brightness-range') as HTMLInputElement | null;
        brightnessRange?.addEventListener('input', () => {
            const v = parseFloat(brightnessRange.value);
            if (!isNaN(v)) {
                Renderer.Get.setMonochromeBrightness(v);
                this._syncMonochromeSliderDisplays();
                this._onMonochromeSettingsChanged();
            }
        });

        if (panel && header) {
            header.addEventListener('mousedown', (e: MouseEvent) => {
                if ((e.target as HTMLElement).closest('.camera-settings-close-btn')) return;
                if (e.button !== 0) return;
                e.preventDefault();

                const rect = panel.getBoundingClientRect();
                const offsetX = e.clientX - rect.left;
                const offsetY = e.clientY - rect.top;

                header.classList.add('grabbing');
                document.body.style.userSelect = 'none';

                const onMouseMove = (moveEvent: MouseEvent) => {
                    const panelWidth = panel.offsetWidth || 244;
                    const panelHeight = panel.offsetHeight || 280;
                    const rawX = moveEvent.clientX - offsetX;
                    const rawY = moveEvent.clientY - offsetY;

                    const clampedX = Math.max(10, Math.min(window.innerWidth - panelWidth - 10, rawX));
                    const clampedY = Math.max(10, Math.min(window.innerHeight - panelHeight - 10, rawY));

                    panel.style.left = `${clampedX}px`;
                    panel.style.top = `${clampedY}px`;
                    panel.style.right = 'auto';
                    this._monochromePanelPos = { x: clampedX, y: clampedY };
                };

                const onMouseUp = () => {
                    header.classList.remove('grabbing');
                    document.body.style.userSelect = '';
                    window.removeEventListener('mousemove', onMouseMove);
                    window.removeEventListener('mouseup', onMouseUp);
                };

                window.addEventListener('mousemove', onMouseMove);
                window.addEventListener('mouseup', onMouseUp);
            });
        }
    }

    private _getColorChartInspectorHTML(): string {
        return `
            <div id="color-chart-inspector-popover" class="camera-settings-popover color-chart-inspector-popover hide">
                <div class="camera-settings-header" id="color-chart-inspector-header">
                    <span class="camera-settings-title" id="color-chart-inspector-title">${LOC('toolbar.color_chart_inspector_title')}</span>
                    <button type="button" class="camera-settings-close-btn" id="color-chart-inspector-close" title="${LOC('misc.close')}" aria-label="${LOC('misc.close')}">×</button>
                </div>
                <div class="camera-settings-body color-chart-inspector-body" id="color-chart-inspector-body"></div>
            </div>
        `;
    }

    private _hideColorChartInspector(): void {
        this._lastColorChartInspectKey = null;
        if (typeof document === 'undefined') return;
        const panel = document.getElementById('color-chart-inspector-popover');
        panel?.classList.add('hide');
    }

    private _formatBlockDisplayName(name: string): string {
        return name.replace(/^minecraft:/, '');
    }

    private _formatRgbText(rgba: { r: number; g: number; b: number; a: number }): string {
        const c = RGBAUtil.toRGBA255(rgba);
        return `${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}`;
    }

    private _getQualityLabel(quality: TColorChartQuality): string {
        switch (quality) {
            case 'excellent': return LOC('toolbar.color_chart_quality_excellent');
            case 'good': return LOC('toolbar.color_chart_quality_good');
            case 'fair': return LOC('toolbar.color_chart_quality_fair');
            case 'poor': return LOC('toolbar.color_chart_quality_poor');
        }
    }

    private _showColorChartInspectorForBlock(
        target: Extract<TInteractionTarget, { type: 'block' }> | null,
        clientPos?: { x: number; y: number },
    ): void {
        if (typeof document === 'undefined') return;
        if (!target || !Renderer.Get.isColorChartEnabled()) {
            this._hideColorChartInspector();
            return;
        }

        const [gx, gy, gz] = target.gridPos;
        const inspect = Renderer.Get.getBlockInspectData(gx, gy, gz);
        if (!inspect) {
            this._hideColorChartInspector();
            return;
        }

        const atlas = Atlas.getVanillaAtlas();
        const atlasBlocks = atlas?.getBlocks();
        const assignMeta = Renderer.Get.getAssignInspectMeta();
        const paletteEntries: IColorChartBlockEntry[] = [];
        if (atlasBlocks) {
            const activePalette = assignMeta?.activePalette && assignMeta.activePalette.length > 0 ?
                assignMeta.activePalette :
                filterBlockNamesByMaterialStyle(
                    this.getActivePaletteBlocks(),
                    this._ui.assign.components.materialFilter.getValue(),
                );
            for (let i = 0; i < activePalette.length; ++i) {
                const block = atlasBlocks.get(activePalette[i]);
                if (block) {
                    paletteEntries.push({
                        name: block.name,
                        colour: block.colour,
                        faces: block.faces,
                    });
                }
            }
            if (paletteEntries.length === 0) {
                atlasBlocks.forEach((block) => {
                    paletteEntries.push({
                        name: block.name,
                        colour: block.colour,
                        faces: block.faces,
                    });
                });
            }
        }

        const excludedBlockNames = new Set<string>();
        if (inspect.isFallableBlocked) {
            AppRuntimeConstants.Get.FALLABLE_BLOCKS.forEach((name) => excludedBlockNames.add(name));
        }
        if (inspect.isGrassBlocked) {
            AppRuntimeConstants.Get.GRASS_LIKE_BLOCKS.forEach((name) => excludedBlockNames.add(name));
        }

        const useContextual = assignMeta ?
            assignMeta.contextualAveraging :
            this._ui.assign.components.contextualAveraging.getValue();
        const faceVisibility = useContextual ? inspect.faceVisibility : 0;
        const currentInfo = atlasBlocks?.get(inspect.blockName);
        const currentColour = currentInfo?.colour ?? { r: 0.5, g: 0.5, b: 0.5, a: 1 };
        const ranking = rankColorChartCandidates(
            inspect.sourceColour,
            inspect.blockName,
            currentColour,
            paletteEntries,
            5,
            faceVisibility,
            currentInfo?.faces,
            {
                contextualAveraging: useContextual,
                excludedBlockNames,
            },
        );

        const comp = ranking.current.comparison;
        const signed = (v: number) => (v > 0 ? `+${v}` : `${v}`);
        const constraintReasons: string[] = [];
        if (ranking.better.length > 0 && assignMeta) {
            if (assignMeta.algorithm !== 'ciede2000') {
                constraintReasons.push(assignMeta.algorithm);
            }
            if (assignMeta.dithering !== 'off') {
                constraintReasons.push(`dithering=${assignMeta.dithering}`);
            }
            if (assignMeta.errorWeight > 0) {
                constraintReasons.push(`smoothness=${(assignMeta.errorWeight * 10).toFixed(2)}`);
            }
            if (assignMeta.blockFilter) {
                constraintReasons.push('block filter');
            }
            if (assignMeta.resolution < 255) {
                constraintReasons.push('colour accuracy');
            }
            if (assignMeta.maxBlockTypes >= 2) {
                constraintReasons.push(`max blocks=${assignMeta.maxBlockTypes}`);
            }
            if (assignMeta.hasColourGrading) {
                constraintReasons.push('colour grading');
            }
            if (assignMeta.calculateLighting) {
                constraintReasons.push('lighting');
            }
        }

        const renderCandidateRows = (items: IColorChartBlockCandidate[], emptyLocKey: string) => {
            if (items.length === 0) {
                return `<div class="cc-empty-note">${emptyLocKey}</div>`;
            }
            return items.map((item) => `
                <div class="cc-candidate-row">
                    <span class="cc-mini-swatch" style="background-color: ${item.comparison.candidateHex};"></span>
                    <span class="cc-candidate-name" title="${item.name}">${this._formatBlockDisplayName(item.name)}</span>
                    <span class="cc-candidate-metrics">${item.comparison.errorPct}% · ΔE ${item.comparison.deltaE00.toFixed(1)}</span>
                </div>
            `).join('');
        };

        const body = document.getElementById('color-chart-inspector-body');
        if (!body) return;

        this._lastColorChartInspectKey = { gridPos: [gx, gy, gz], clientPos };

        body.innerHTML = `
            <div class="cc-top-meta">
                <div class="cc-block-title-wrap">
                    <span class="cc-block-name" title="${inspect.blockName}">${this._formatBlockDisplayName(inspect.blockName)}</span>
                    <span class="cc-block-coords">(${gx}, ${gy}, ${gz})</span>
                </div>
                <span class="cc-quality-badge cc-quality-${comp.quality}">${this._getQualityLabel(comp.quality)}</span>
            </div>

            <div class="cc-colour-compare-grid">
                <div class="cc-colour-card">
                    <div class="cc-colour-card-label">${LOC('toolbar.color_chart_current_colour')}</div>
                    <div class="cc-swatch-row">
                        <span class="cc-swatch" style="background-color: ${comp.candidateHex};"></span>
                        <div class="cc-colour-values">
                            <span class="cc-hex">${comp.candidateHex.toUpperCase()}</span>
                            <span class="cc-rgb">RGB(${this._formatRgbText(ranking.current.colour)})</span>
                        </div>
                    </div>
                </div>
                <div class="cc-colour-card">
                    <div class="cc-colour-card-label">${LOC('toolbar.color_chart_source_colour')}</div>
                    <div class="cc-swatch-row">
                        <span class="cc-swatch" style="background-color: ${comp.sourceHex};"></span>
                        <div class="cc-colour-values">
                            <span class="cc-hex">${comp.sourceHex.toUpperCase()}</span>
                            <span class="cc-rgb">RGB(${this._formatRgbText(inspect.sourceColour)})</span>
                        </div>
                    </div>
                </div>
            </div>

            <div class="cc-diff-card">
                <div class="cc-section-label">${LOC('toolbar.color_chart_difference')}</div>
                <div class="cc-diff-metrics">
                    <span class="cc-diff-pill"><strong>${comp.errorPct}%</strong> err</span>
                    <span class="cc-diff-pill">ΔE₀₀ <strong>${comp.deltaE00.toFixed(1)}</strong></span>
                    <span class="cc-diff-pill">ΔRGB (${signed(comp.deltaR)}, ${signed(comp.deltaG)}, ${signed(comp.deltaB)})</span>
                    <span class="cc-diff-pill">|Δ| <strong>${comp.rgbDistance}</strong></span>
                </div>
            </div>

            ${constraintReasons.length > 0 ? `<div class="cc-constraint-note">${LOC('toolbar.color_chart_constraint_note', { reasons: constraintReasons.join(', ') })}</div>` : ''}

            <div class="cc-candidates-section">
                <div class="cc-section-label">${LOC('toolbar.color_chart_better_blocks')}</div>
                <div class="cc-candidates-list">
                    ${renderCandidateRows(ranking.better, LOC('toolbar.color_chart_none_better'))}
                </div>
            </div>

            <div class="cc-candidates-section">
                <div class="cc-section-label">${LOC('toolbar.color_chart_worse_blocks')}</div>
                <div class="cc-candidates-list">
                    ${renderCandidateRows(ranking.worse, LOC('toolbar.color_chart_none_worse'))}
                </div>
            </div>
        `;

        const panel = document.getElementById('color-chart-inspector-popover');
        if (!panel) return;
        panel.classList.remove('hide');

        const panelWidth = panel.offsetWidth || 356;
        const panelHeight = panel.offsetHeight || 390;
        let left = this._colorChartInspectorPos?.x ?? (clientPos ? clientPos.x + 18 : 420);
        let top = this._colorChartInspectorPos?.y ?? (clientPos ? clientPos.y - 48 : 110);
        left = Math.max(12, Math.min(window.innerWidth - panelWidth - 12, Math.round(left)));
        top = Math.max(12, Math.min(window.innerHeight - panelHeight - 12, Math.round(top)));
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
    }

    private _refreshColorChartInspectorTranslations(): void {
        if (typeof document === 'undefined') return;
        const titleEl = document.getElementById('color-chart-inspector-title');
        if (titleEl) {
            titleEl.textContent = LOC('toolbar.color_chart_inspector_title');
        }
        if (this._lastColorChartInspectKey && Renderer.Get.isColorChartEnabled()) {
            this._showColorChartInspectorForBlock({
                type: 'block',
                gridPos: this._lastColorChartInspectKey.gridPos,
                center: new Vector3(0, 0, 0),
            }, this._lastColorChartInspectKey.clientPos);
        }
    }

    private _registerColorChartInspectorEvents(): void {
        if (typeof document === 'undefined') return;

        InteractionManager.Get.setColorChartBlockClickHandler((target, clientPos) => {
            this._showColorChartInspectorForBlock(target, clientPos);
        });

        const panel = document.getElementById('color-chart-inspector-popover');
        const header = document.getElementById('color-chart-inspector-header');
        const closeBtn = document.getElementById('color-chart-inspector-close');

        closeBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            this._hideColorChartInspector();
            if (!InteractionManager.Get.isEnabled()) {
                InteractionManager.Get.selectedTarget = null;
                Renderer.Get.forceRedraw();
            }
        });

        if (panel && header) {
            header.addEventListener('mousedown', (e: MouseEvent) => {
                if ((e.target as HTMLElement).closest('.camera-settings-close-btn')) return;
                if (e.button !== 0) return;
                e.preventDefault();

                const rect = panel.getBoundingClientRect();
                const offsetX = e.clientX - rect.left;
                const offsetY = e.clientY - rect.top;

                header.classList.add('grabbing');
                document.body.style.userSelect = 'none';

                const onMouseMove = (moveEvent: MouseEvent) => {
                    const panelWidth = panel.offsetWidth || 356;
                    const panelHeight = panel.offsetHeight || 390;
                    const rawX = moveEvent.clientX - offsetX;
                    const rawY = moveEvent.clientY - offsetY;

                    const clampedX = Math.max(10, Math.min(window.innerWidth - panelWidth - 10, rawX));
                    const clampedY = Math.max(10, Math.min(window.innerHeight - panelHeight - 10, rawY));

                    panel.style.left = `${clampedX}px`;
                    panel.style.top = `${clampedY}px`;
                    panel.style.right = 'auto';
                    this._colorChartInspectorPos = { x: clampedX, y: clampedY };
                };

                const onMouseUp = () => {
                    header.classList.remove('grabbing');
                    document.body.style.userSelect = '';
                    window.removeEventListener('mousemove', onMouseMove);
                    window.removeEventListener('mouseup', onMouseUp);
                };

                window.addEventListener('mousemove', onMouseMove);
                window.addEventListener('mouseup', onMouseUp);
            });
        }
    }

    private _getLightingSectionHTML(): string {
        return `
            <div class="sidebar-section-block" id="sidebar_section_lighting" data-section="lighting">
                <div class="container-group" id="group_lighting">
                    <div class="group-heading" id="component_header_lighting">${MiscComponents.createGroupHeader(LOC('lighting.heading'))}</div>
                    <div class="lighting-section-actions">
                        <button
                            type="button"
                            class="lighting-action-btn"
                            id="lighting-add-bulb-btn"
                            title="${this._escapeMonoHTML(LOC('lighting.add_bulb_tooltip'))}"
                            aria-label="${this._escapeMonoHTML(LOC('lighting.add_bulb_label'))}"
                        >
                            <span class="lighting-btn-icon">${AppIcons.LIGHT_BULB}</span>
                            <span class="lighting-btn-count hide" id="lighting-count-badge">0</span>
                        </button>
                        <button
                            type="button"
                            class="lighting-action-btn"
                            id="lighting-delight-modal-btn"
                            title="${this._escapeMonoHTML(LOC('lighting.delight_open_btn_tooltip'))}"
                            aria-label="${this._escapeMonoHTML(LOC('lighting.delight_open_btn_label'))}"
                            aria-expanded="false"
                        >
                            <span class="lighting-btn-icon">${AppIcons.DELIGHT}</span>
                        </button>
                    </div>
                    <div class="lighting-mesh-only-note hide" id="lighting-mesh-only-note">${this._escapeMonoHTML(LOC('lighting.mesh_only_hint'))}</div>
                </div>
            </div>
        `;
    }

    private _getDelightSettingsModalHTML(): string {
        return `
            <div id="delight-settings-popover" class="camera-settings-popover delight-settings-popover hide" role="dialog" aria-labelledby="delight-settings-title">
                <div class="camera-settings-header" id="delight-settings-header">
                    <span class="camera-settings-title" id="delight-settings-title">${this._escapeMonoHTML(LOC('lighting.delight_modal_title'))}</span>
                    <button type="button" class="camera-settings-close-btn" id="delight-settings-close" title="${this._escapeMonoHTML(LOC('misc.close'))}" aria-label="${this._escapeMonoHTML(LOC('misc.close'))}">×</button>
                </div>
                <div class="camera-settings-body delight-settings-body">
                    <div class="lighting-delight-algo-badge" id="lighting-delight-algo-badge">
                        <span class="light-field-label" id="lighting-delight-algo-label">${this._escapeMonoHTML(LOC('lighting.delight_algo_label'))}</span>
                        <span class="lighting-delight-algo-value" id="lighting-delight-algo-value">${this._escapeMonoHTML(LOC('lighting.delight_algo_fast'))}</span>
                    </div>
                    <div class="lighting-delight-presets" id="lighting-delight-presets">
                        <button type="button" class="light-seg-btn" data-delight-preset="soft" id="delight-preset-soft">${this._escapeMonoHTML(LOC('lighting.delight_preset_soft'))}</button>
                        <button type="button" class="light-seg-btn active" data-delight-preset="tripo" id="delight-preset-tripo">${this._escapeMonoHTML(LOC('lighting.delight_preset_tripo'))}</button>
                        <button type="button" class="light-seg-btn" data-delight-preset="strong" id="delight-preset-strong">${this._escapeMonoHTML(LOC('lighting.delight_preset_strong'))}</button>
                    </div>
                    <div class="lighting-delight-slider-row">
                        <div class="lighting-delight-head">
                            <label class="light-field-label" for="lighting-delight-strength-range" id="lighting-delight-strength-label">${this._escapeMonoHTML(LOC('lighting.delight_strength_label'))}</label>
                            <span class="lighting-delight-val" id="lighting-delight-strength-val">75%</span>
                        </div>
                        <input type="range" id="lighting-delight-strength-range" min="0" max="1" step="0.05" value="0.75" />
                        <div class="lighting-delight-slider-desc" id="lighting-delight-strength-desc">${this._escapeMonoHTML(LOC('lighting.delight_strength_desc'))}</div>
                    </div>
                    <div class="lighting-delight-slider-row">
                        <div class="lighting-delight-head">
                            <label class="light-field-label" for="lighting-delight-specular-range" id="lighting-delight-specular-label">${this._escapeMonoHTML(LOC('lighting.delight_specular_label'))}</label>
                            <span class="lighting-delight-val" id="lighting-delight-specular-val">70%</span>
                        </div>
                        <input type="range" id="lighting-delight-specular-range" min="0" max="1" step="0.05" value="0.7" />
                        <div class="lighting-delight-slider-desc" id="lighting-delight-specular-desc">${this._escapeMonoHTML(LOC('lighting.delight_specular_desc'))}</div>
                    </div>
                    <div class="lighting-delight-slider-row">
                        <div class="lighting-delight-head">
                            <label class="light-field-label" for="lighting-delight-shadow-range" id="lighting-delight-shadow-label">${this._escapeMonoHTML(LOC('lighting.delight_shadow_label'))}</label>
                            <span class="lighting-delight-val" id="lighting-delight-shadow-val">70%</span>
                        </div>
                        <input type="range" id="lighting-delight-shadow-range" min="0" max="1" step="0.05" value="0.7" />
                        <div class="lighting-delight-slider-desc" id="lighting-delight-shadow-desc">${this._escapeMonoHTML(LOC('lighting.delight_shadow_desc'))}</div>
                    </div>
                    <div class="lighting-delight-hint" id="lighting-delight-hint">${this._escapeMonoHTML(LOC('lighting.delight_help_hint'))}</div>
                    <button type="button" class="lighting-delight-apply-btn" id="lighting-delight-apply-btn">
                        ${this._escapeMonoHTML(LOC('lighting.delight_apply_btn'))}
                    </button>
                    <div class="light-segmented-row lighting-delight-compare hide" id="lighting-delight-compare-row">
                        <button type="button" class="light-seg-btn active" id="lighting-delight-view-delighted">${this._escapeMonoHTML(LOC('lighting.delight_view_delighted'))}</button>
                        <button type="button" class="light-seg-btn" id="lighting-delight-view-original">${this._escapeMonoHTML(LOC('lighting.delight_view_original'))}</button>
                    </div>
                    <div class="lighting-delight-status hide" id="lighting-delight-status"></div>
                </div>
            </div>
        `;
    }

    private _getLightSettingsModalHTML(): string {
        return `
            <div id="light-settings-popover" class="camera-settings-popover light-settings-popover hide" role="dialog" aria-labelledby="light-settings-title">
                <div class="camera-settings-header" id="light-settings-header">
                    <span class="camera-settings-title" id="light-settings-title">${this._escapeMonoHTML(LOC('lighting.modal_title'))}</span>
                    <button type="button" class="camera-settings-close-btn" id="light-settings-close" title="${this._escapeMonoHTML(LOC('misc.close'))}" aria-label="${this._escapeMonoHTML(LOC('misc.close'))}">×</button>
                </div>
                <div class="camera-settings-body light-settings-body">
                    <div class="light-field-row light-name-row">
                        <label class="light-field-label" for="light-settings-name" id="light-label-name">${this._escapeMonoHTML(LOC('lighting.field_name'))}</label>
                        <input type="text" class="light-text-input" id="light-settings-name" maxlength="48" />
                        <label class="light-enabled-toggle" for="light-settings-enabled">
                            <input type="checkbox" id="light-settings-enabled" />
                            <span id="light-label-enabled">${this._escapeMonoHTML(LOC('lighting.field_enabled'))}</span>
                        </label>
                    </div>

                    <div class="light-field-group">
                        <span class="light-field-label" id="light-label-type">${this._escapeMonoHTML(LOC('lighting.field_type'))}</span>
                        <div class="light-segmented-row">
                            <button type="button" class="light-seg-btn" data-light-type="spot" id="light-type-spot">${this._escapeMonoHTML(LOC('lighting.type_spot'))}</button>
                            <button type="button" class="light-seg-btn" data-light-type="point" id="light-type-point">${this._escapeMonoHTML(LOC('lighting.type_point'))}</button>
                            <button type="button" class="light-seg-btn" data-light-type="directional" id="light-type-directional">${this._escapeMonoHTML(LOC('lighting.type_directional'))}</button>
                        </div>
                    </div>

                    <div class="light-aim-lock-row hide" id="light-aim-lock-row">
                        <div class="light-aim-lock-info">
                            <span class="light-aim-lock-title" id="light-label-aim-lock">${this._escapeMonoHTML(LOC('lighting.field_aim_lock'))}</span>
                            <span class="light-aim-lock-coords" id="light-aim-lock-coords">0.00, 0.00, 0.00</span>
                        </div>
                        <button type="button" class="light-unlock-aim-btn" id="light-unlock-aim-btn">${this._escapeMonoHTML(LOC('lighting.unlock_aim_button'))}</button>
                    </div>

                    <div class="light-field-group">
                        <span class="light-field-label" id="light-label-position">${this._escapeMonoHTML(LOC('lighting.field_position'))}</span>
                        <div class="light-vec3-row">
                            <label class="light-axis-cell"><span>X</span><input type="number" step="0.05" id="light-pos-x" /></label>
                            <label class="light-axis-cell"><span>Y</span><input type="number" step="0.05" id="light-pos-y" /></label>
                            <label class="light-axis-cell"><span>Z</span><input type="number" step="0.05" id="light-pos-z" /></label>
                        </div>
                    </div>

                    <div class="light-field-group" id="light-rot-group">
                        <span class="light-field-label" id="light-label-rotation">${this._escapeMonoHTML(LOC('lighting.field_rotation'))}</span>
                        <div class="light-vec3-row">
                            <label class="light-axis-cell"><span>X</span><input type="number" step="1" min="-360" max="360" id="light-rot-x" /></label>
                            <label class="light-axis-cell"><span>Y</span><input type="number" step="1" min="-360" max="360" id="light-rot-y" /></label>
                            <label class="light-axis-cell"><span>Z</span><input type="number" step="1" min="-360" max="360" id="light-rot-z" /></label>
                        </div>
                    </div>

                    <div class="light-field-row light-color-row">
                        <label class="light-field-label" for="light-color-input" id="light-label-color">${this._escapeMonoHTML(LOC('lighting.field_color'))}</label>
                        <div class="light-color-picker-wrap">
                            <input type="color" id="light-color-input" value="#fff6e8" />
                            <span class="light-hex-readout" id="light-color-hex">#FFF6E8</span>
                        </div>
                    </div>

                    <div class="light-slider-row">
                        <div class="light-slider-head">
                            <label class="light-field-label" for="light-intensity-range" id="light-label-intensity">${this._escapeMonoHTML(LOC('lighting.field_intensity'))}</label>
                            <span class="light-slider-val" id="light-intensity-val">1.35</span>
                        </div>
                        <input type="range" min="0" max="5" step="0.05" id="light-intensity-range" />
                    </div>

                    <div class="light-slider-row">
                        <div class="light-slider-head">
                            <label class="light-field-label" for="light-range-range" id="light-label-range">${this._escapeMonoHTML(LOC('lighting.field_range'))}</label>
                            <span class="light-slider-val" id="light-range-val">4.0</span>
                        </div>
                        <input type="range" min="0.5" max="60" step="0.5" id="light-range-range" />
                    </div>

                    <div class="light-slider-row" id="light-spot-angle-row">
                        <div class="light-slider-head">
                            <label class="light-field-label" for="light-spot-angle-range" id="light-label-spot-angle">${this._escapeMonoHTML(LOC('lighting.field_spot_angle'))}</label>
                            <span class="light-slider-val" id="light-spot-angle-val">45°</span>
                        </div>
                        <input type="range" min="8" max="85" step="1" id="light-spot-angle-range" />
                    </div>

                    <div class="light-shadow-section">
                        <div class="light-field-row">
                            <label class="light-enabled-toggle" for="light-cast-shadows">
                                <input type="checkbox" id="light-cast-shadows" checked />
                                <span id="light-label-cast-shadows">${this._escapeMonoHTML(LOC('lighting.field_cast_shadows'))}</span>
                            </label>
                        </div>

                        <div class="light-shadow-controls" id="light-shadow-controls">
                            <div class="light-slider-row">
                                <div class="light-slider-head">
                                    <label class="light-field-label" for="light-shadow-strength-range" id="light-label-shadow-strength">${this._escapeMonoHTML(LOC('lighting.field_shadow_strength'))}</label>
                                    <span class="light-slider-val" id="light-shadow-strength-val">92%</span>
                                </div>
                                <input type="range" min="0" max="1" step="0.02" id="light-shadow-strength-range" />
                            </div>

                            <div class="light-slider-row">
                                <div class="light-slider-head">
                                    <label class="light-field-label" for="light-shadow-softness-range" id="light-label-shadow-softness">${this._escapeMonoHTML(LOC('lighting.field_shadow_softness'))}</label>
                                    <span class="light-slider-val" id="light-shadow-softness-val">35%</span>
                                </div>
                                <input type="range" min="0" max="1" step="0.02" id="light-shadow-softness-range" />
                            </div>

                            <div class="light-slider-row">
                                <div class="light-slider-head">
                                    <label class="light-field-label" for="light-shadow-bias-range" id="light-label-shadow-bias">${this._escapeMonoHTML(LOC('lighting.field_shadow_bias'))}</label>
                                    <span class="light-slider-val" id="light-shadow-bias-val">0.0040</span>
                                </div>
                                <input type="range" min="0.0005" max="0.025" step="0.0005" id="light-shadow-bias-range" />
                            </div>
                        </div>
                    </div>

                    <div class="light-modal-footer">
                        <button type="button" class="light-delete-btn" id="light-settings-delete-btn">${this._escapeMonoHTML(LOC('lighting.delete_button'))}</button>
                    </div>
                </div>
            </div>
        `;
    }

    private _closeLightSettingsModal(): void {
        this._editingLightId = null;
        if (typeof document === 'undefined') return;
        document.getElementById('light-settings-popover')?.classList.add('hide');
    }

    private _closeDelightSettingsModal(): void {
        this._isDelightModalOpen = false;
        if (typeof document === 'undefined') return;
        document.getElementById('delight-settings-popover')?.classList.add('hide');
        const btn = document.getElementById('lighting-delight-modal-btn');
        if (btn) {
            btn.classList.remove('active');
            btn.setAttribute('aria-expanded', 'false');
        }
    }

    private _toggleDelightSettingsModal(): void {
        if (this._isDelightModalOpen) {
            this._closeDelightSettingsModal();
            return;
        }
        if (typeof document === 'undefined' || Renderer.Get.getActiveMeshType() !== MeshType.TriangleMesh) return;
        const panel = document.getElementById('delight-settings-popover');
        if (!panel) return;
        this._isDelightModalOpen = true;
        panel.classList.remove('hide');

        const btn = document.getElementById('lighting-delight-modal-btn');
        if (btn) {
            btn.classList.add('active');
            btn.setAttribute('aria-expanded', 'true');
        }

        const panelWidth = panel.offsetWidth || 320;
        const panelHeight = panel.offsetHeight || 420;
        let left = this._delightModalPos?.x;
        let top = this._delightModalPos?.y;
        if (left === undefined || top === undefined) {
            const btnRect = btn?.getBoundingClientRect();
            left = btnRect ? btnRect.right + 12 : Math.round(window.innerWidth * 0.45);
            top = btnRect ? btnRect.top - 16 : 120;
        }
        left = Math.max(10, Math.min(window.innerWidth - panelWidth - 10, Math.round(left)));
        top = Math.max(10, Math.min(window.innerHeight - panelHeight - 10, Math.round(top)));
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
        this._delightModalPos = { x: left, y: top };
    }

    private _populateLightSettingsModal(light: ISceneLight): void {
        if (typeof document === 'undefined') return;

        const nameInput = document.getElementById('light-settings-name') as HTMLInputElement | null;
        if (nameInput && document.activeElement !== nameInput) {
            nameInput.value = light.name;
        }

        const enabledCb = document.getElementById('light-settings-enabled') as HTMLInputElement | null;
        if (enabledCb) {
            enabledCb.checked = light.enabled;
        }

        document.querySelectorAll<HTMLButtonElement>('[data-light-type]').forEach((btn) => {
            const active = btn.dataset.lightType === light.type;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-pressed', String(active));
        });

        const isAimLocked = light.type !== 'point' && light.lockedTarget !== null;
        const aimLockRow = document.getElementById('light-aim-lock-row');
        if (aimLockRow) {
            aimLockRow.classList.toggle('hide', !isAimLocked);
        }
        const aimLockCoords = document.getElementById('light-aim-lock-coords');
        if (aimLockCoords && light.lockedTarget) {
            aimLockCoords.textContent = `${light.lockedTarget.x.toFixed(2)}, ${light.lockedTarget.y.toFixed(2)}, ${light.lockedTarget.z.toFixed(2)}`;
        }

        const setNum = (id: string, val: number, decimals: number, disabled = false) => {
            const el = document.getElementById(id) as HTMLInputElement | null;
            if (el) {
                el.disabled = disabled;
                if (document.activeElement !== el) {
                    el.value = val.toFixed(decimals);
                }
            }
        };
        setNum('light-pos-x', light.position.x, 3);
        setNum('light-pos-y', light.position.y, 3);
        setNum('light-pos-z', light.position.z, 3);

        const rotGroup = document.getElementById('light-rot-group');
        if (rotGroup) {
            rotGroup.classList.toggle('hide', light.type === 'point');
            rotGroup.classList.toggle('is-locked', isAimLocked);
        }
        setNum('light-rot-x', light.rotationDeg.x, 1, isAimLocked);
        setNum('light-rot-y', light.rotationDeg.y, 1, isAimLocked);
        setNum('light-rot-z', light.rotationDeg.z, 1, isAimLocked);

        const colorInput = document.getElementById('light-color-input') as HTMLInputElement | null;
        if (colorInput && document.activeElement !== colorInput) {
            colorInput.value = light.colorHex;
        }
        const colorHexEl = document.getElementById('light-color-hex');
        if (colorHexEl) {
            colorHexEl.textContent = light.colorHex.toUpperCase();
        }

        const intRange = document.getElementById('light-intensity-range') as HTMLInputElement | null;
        if (intRange) intRange.value = String(light.intensity);
        const intVal = document.getElementById('light-intensity-val');
        if (intVal) intVal.textContent = light.intensity.toFixed(2);

        const rangeRange = document.getElementById('light-range-range') as HTMLInputElement | null;
        if (rangeRange) rangeRange.value = String(light.range);
        const rangeVal = document.getElementById('light-range-val');
        if (rangeVal) rangeVal.textContent = light.range.toFixed(1);

        const spotRow = document.getElementById('light-spot-angle-row');
        if (spotRow) {
            spotRow.classList.toggle('hide', light.type !== 'spot');
        }
        const spotRange = document.getElementById('light-spot-angle-range') as HTMLInputElement | null;
        if (spotRange) spotRange.value = String(light.spotAngleDeg);
        const spotVal = document.getElementById('light-spot-angle-val');
        if (spotVal) spotVal.textContent = `${Math.round(light.spotAngleDeg)}°`;

        const castShadows = light.castShadows !== false;
        const castCb = document.getElementById('light-cast-shadows') as HTMLInputElement | null;
        if (castCb) castCb.checked = castShadows;
        const shadowControls = document.getElementById('light-shadow-controls');
        if (shadowControls) shadowControls.classList.toggle('hide', !castShadows);

        const str = light.shadowStrength ?? 0.92;
        const strRange = document.getElementById('light-shadow-strength-range') as HTMLInputElement | null;
        if (strRange) strRange.value = String(str);
        const strVal = document.getElementById('light-shadow-strength-val');
        if (strVal) strVal.textContent = `${Math.round(str * 100)}%`;

        const soft = light.shadowSoftness ?? 0.35;
        const softRange = document.getElementById('light-shadow-softness-range') as HTMLInputElement | null;
        if (softRange) softRange.value = String(soft);
        const softVal = document.getElementById('light-shadow-softness-val');
        if (softVal) softVal.textContent = `${Math.round(soft * 100)}%`;

        const bias = light.shadowBias ?? 0.004;
        const biasRange = document.getElementById('light-shadow-bias-range') as HTMLInputElement | null;
        if (biasRange) biasRange.value = String(bias);
        const biasVal = document.getElementById('light-shadow-bias-val');
        if (biasVal) biasVal.textContent = bias.toFixed(4);
    }

    private _openLightSettingsModal(lightId: string, clientPos?: { x: number; y: number }): void {
        if (typeof document === 'undefined' || Renderer.Get.getActiveMeshType() !== MeshType.TriangleMesh) return;
        const light = Renderer.Get.getSceneLight(lightId);
        if (!light) return;

        this._editingLightId = lightId;
        this._populateLightSettingsModal(light);

        const panel = document.getElementById('light-settings-popover');
        if (!panel) return;
        panel.classList.remove('hide');

        const panelWidth = panel.offsetWidth || 308;
        const panelHeight = panel.offsetHeight || 420;
        let left = this._lightModalPos?.x ?? (clientPos ? clientPos.x + 18 : Math.round(window.innerWidth * 0.52));
        let top = this._lightModalPos?.y ?? (clientPos ? clientPos.y - 80 : 120);
        left = Math.max(10, Math.min(window.innerWidth - panelWidth - 10, Math.round(left)));
        top = Math.max(10, Math.min(window.innerHeight - panelHeight - 10, Math.round(top)));
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
        this._lightModalPos = { x: left, y: top };
    }

    public syncLightingUI(): void {
        this._syncLightingUI(Renderer.Get.getSceneLights(), Renderer.Get.getSelectedLightId());
    }

    private _syncLightingAvailabilityIfChanged(): void {
        const hasImportedMesh = this._appContext?.hasImportedMesh() ?? false;
        const isBusy = this._appContext?.isActionBusy() ?? false;
        const activeType = Renderer.Get.getActiveMeshType();
        const key = `${hasImportedMesh ? 1 : 0}|${isBusy ? 1 : 0}|${activeType}`;
        if (key !== this._lastLightingSyncKey) {
            this._syncLightingUI(Renderer.Get.getSceneLights(), Renderer.Get.getSelectedLightId());
        }
    }

    private _syncLightingUI(lights: readonly ISceneLight[], _selectedLightId: string | null): void {
        if (typeof document === 'undefined') return;

        const hasImportedMesh = this._appContext?.hasImportedMesh() ?? false;
        const isBusy = this._appContext?.isActionBusy() ?? false;
        const activeType = Renderer.Get.getActiveMeshType();
        this._lastLightingSyncKey = `${hasImportedMesh ? 1 : 0}|${isBusy ? 1 : 0}|${activeType}`;
        const canConfigureLighting = hasImportedMesh && !isBusy && activeType === MeshType.TriangleMesh;

        const groupEl = document.getElementById('group_lighting');
        if (groupEl) {
            groupEl.classList.toggle('is-disabled', !canConfigureLighting);
        }

        const noteEl = document.getElementById('lighting-mesh-only-note');
        if (noteEl) {
            noteEl.classList.toggle('hide', !(hasImportedMesh && activeType !== MeshType.TriangleMesh));
        }

        const addBtn = document.getElementById('lighting-add-bulb-btn') as HTMLButtonElement | null;
        const badge = document.getElementById('lighting-count-badge');
        if (badge) {
            badge.textContent = String(lights.length);
            badge.classList.toggle('hide', lights.length === 0);
        }
        if (addBtn) {
            addBtn.disabled = !canConfigureLighting;
            addBtn.classList.toggle('has-lights', lights.length > 0);
            addBtn.classList.toggle('at-limit', lights.length >= MAX_SCENE_LIGHTS);
        }

        const delightState = this._appContext?.getDelightState();
        const delightModalBtn = document.getElementById('lighting-delight-modal-btn') as HTMLButtonElement | null;
        if (delightModalBtn) {
            delightModalBtn.disabled = !canConfigureLighting;
            delightModalBtn.classList.toggle('has-delight', Boolean(delightState?.showingDelighted));
            delightModalBtn.classList.toggle('active', this._isDelightModalOpen && canConfigureLighting);
            delightModalBtn.setAttribute('aria-expanded', String(this._isDelightModalOpen && canConfigureLighting));
        }
        for (const sid of ['lighting-delight-strength-range', 'lighting-delight-specular-range', 'lighting-delight-shadow-range']) {
            const el = document.getElementById(sid) as HTMLInputElement | null;
            if (el) el.disabled = !canConfigureLighting || this._isDelightBusy;
        }
        const applyBtn = document.getElementById('lighting-delight-apply-btn') as HTMLButtonElement | null;
        if (applyBtn) {
            applyBtn.disabled = !canConfigureLighting || this._isDelightBusy;
            applyBtn.textContent = this._isDelightBusy ?
                LOC('lighting.delight_running') :
                LOC('lighting.delight_apply_btn');
        }
        const compareRow = document.getElementById('lighting-delight-compare-row');
        const viewDelightedBtn = document.getElementById('lighting-delight-view-delighted') as HTMLButtonElement | null;
        const viewOriginalBtn = document.getElementById('lighting-delight-view-original') as HTMLButtonElement | null;
        const hasBackup = Boolean(delightState?.hasBackup);
        if (compareRow) compareRow.classList.toggle('hide', !hasBackup);
        if (viewDelightedBtn) {
            viewDelightedBtn.classList.toggle('active', Boolean(delightState?.showingDelighted));
            viewDelightedBtn.disabled = !canConfigureLighting || !hasBackup || this._isDelightBusy;
        }
        if (viewOriginalBtn) {
            viewOriginalBtn.classList.toggle('active', Boolean(hasBackup && !delightState?.showingDelighted));
            viewOriginalBtn.disabled = !canConfigureLighting || !hasBackup || this._isDelightBusy;
        }
        const statusEl = document.getElementById('lighting-delight-status');
        if (statusEl) {
            if (delightState?.hasBackup) {
                statusEl.classList.remove('hide');
                statusEl.textContent = LOC('lighting.delight_backup_status', {
                    mode: delightState.showingDelighted ?
                        LOC('lighting.delight_view_delighted') :
                        LOC('lighting.delight_view_original'),
                    spec: delightState.specularPixelsFixed,
                });
            } else {
                statusEl.classList.add('hide');
            }
        }

        if (!canConfigureLighting) {
            if (this._editingLightId) {
                this._closeLightSettingsModal();
            }
            if (this._isDelightModalOpen) {
                this._closeDelightSettingsModal();
            }
        } else if (this._editingLightId) {
            const target = lights.find((l) => l.id === this._editingLightId);
            if (!target) {
                this._closeLightSettingsModal();
            } else {
                this._populateLightSettingsModal(target);
            }
        }
    }

    private _refreshLightingSectionTranslations(): void {
        if (typeof document === 'undefined') return;
        const header = document.getElementById('component_header_lighting');
        if (header) {
            header.innerHTML = MiscComponents.createGroupHeader(LOC('lighting.heading'));
        }
        const addBtn = document.getElementById('lighting-add-bulb-btn');
        if (addBtn) {
            addBtn.setAttribute('title', LOC('lighting.add_bulb_tooltip'));
            addBtn.setAttribute('aria-label', LOC('lighting.add_bulb_label'));
        }
        const delightBtn = document.getElementById('lighting-delight-modal-btn');
        if (delightBtn) {
            delightBtn.setAttribute('title', LOC('lighting.delight_open_btn_tooltip'));
            delightBtn.setAttribute('aria-label', LOC('lighting.delight_open_btn_label'));
        }
        const setText = (id: string, text: string) => {
            const el = document.getElementById(id);
            if (el) el.textContent = text;
        };
        setText('delight-settings-title', LOC('lighting.delight_modal_title'));
        setText('lighting-delight-algo-label', LOC('lighting.delight_algo_label'));
        setText('lighting-delight-algo-value', LOC('lighting.delight_algo_fast'));
        setText('delight-preset-soft', LOC('lighting.delight_preset_soft'));
        setText('delight-preset-tripo', LOC('lighting.delight_preset_tripo'));
        setText('delight-preset-strong', LOC('lighting.delight_preset_strong'));
        setText('lighting-delight-strength-label', LOC('lighting.delight_strength_label'));
        setText('lighting-delight-strength-desc', LOC('lighting.delight_strength_desc'));
        setText('lighting-delight-specular-label', LOC('lighting.delight_specular_label'));
        setText('lighting-delight-specular-desc', LOC('lighting.delight_specular_desc'));
        setText('lighting-delight-shadow-label', LOC('lighting.delight_shadow_label'));
        setText('lighting-delight-shadow-desc', LOC('lighting.delight_shadow_desc'));
        setText('lighting-delight-hint', LOC('lighting.delight_help_hint'));
        setText('lighting-delight-apply-btn', this._isDelightBusy ? LOC('lighting.delight_running') : LOC('lighting.delight_apply_btn'));
        setText('lighting-delight-view-delighted', LOC('lighting.delight_view_delighted'));
        setText('lighting-delight-view-original', LOC('lighting.delight_view_original'));
        setText('lighting-mesh-only-note', LOC('lighting.mesh_only_hint'));
        setText('light-settings-title', LOC('lighting.modal_title'));
        setText('light-label-name', LOC('lighting.field_name'));
        setText('light-label-enabled', LOC('lighting.field_enabled'));
        setText('light-label-type', LOC('lighting.field_type'));
        setText('light-type-spot', LOC('lighting.type_spot'));
        setText('light-type-point', LOC('lighting.type_point'));
        setText('light-type-directional', LOC('lighting.type_directional'));
        setText('light-label-aim-lock', LOC('lighting.field_aim_lock'));
        setText('light-unlock-aim-btn', LOC('lighting.unlock_aim_button'));
        setText('light-label-position', LOC('lighting.field_position'));
        setText('light-label-rotation', LOC('lighting.field_rotation'));
        setText('light-label-color', LOC('lighting.field_color'));
        setText('light-label-intensity', LOC('lighting.field_intensity'));
        setText('light-label-range', LOC('lighting.field_range'));
        setText('light-label-spot-angle', LOC('lighting.field_spot_angle'));
        setText('light-label-cast-shadows', LOC('lighting.field_cast_shadows'));
        setText('light-label-shadow-strength', LOC('lighting.field_shadow_strength'));
        setText('light-label-shadow-softness', LOC('lighting.field_shadow_softness'));
        setText('light-label-shadow-bias', LOC('lighting.field_shadow_bias'));
        setText('light-settings-delete-btn', LOC('lighting.delete_button'));
    }

    private _registerLightingEvents(): void {
        if (typeof document === 'undefined') return;

        Renderer.Get.setOnLightsChanged((lights, selectedId) => {
            this._syncLightingUI(lights, selectedId);
        });
        Renderer.Get.setOnOpenLightSettings((lightId, clientPos) => {
            this._openLightSettingsModal(lightId, clientPos);
        });

        document.getElementById('lighting-add-bulb-btn')?.addEventListener('click', () => {
            if (Renderer.Get.getActiveMeshType() !== MeshType.TriangleMesh) {
                return;
            }
            const added = Renderer.Get.addSceneLight();
            if (!added) {
                AppConsole.warning(LOC('lighting.max_lights_reached'));
                return;
            }
            AppConsole.info(LOC('lighting.added_light', { name: added.name }));
        });

        document.getElementById('lighting-delight-modal-btn')?.addEventListener('click', () => {
            if (Renderer.Get.getActiveMeshType() !== MeshType.TriangleMesh) {
                return;
            }
            this._toggleDelightSettingsModal();
        });

        document.getElementById('delight-settings-close')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this._closeDelightSettingsModal();
        });

        const setSliderVal = (rangeId: string, valId: string, v: number) => {
            const r = document.getElementById(rangeId) as HTMLInputElement | null;
            const o = document.getElementById(valId);
            if (r) r.value = String(v);
            if (o) o.textContent = `${Math.round(v * 100)}%`;
        };
        document.querySelectorAll<HTMLButtonElement>('[data-delight-preset]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const preset = btn.getAttribute('data-delight-preset');
                document.querySelectorAll<HTMLButtonElement>('[data-delight-preset]').forEach((b) =>
                    b.classList.toggle('active', b === btn),
                );
                if (preset === 'soft') {
                    setSliderVal('lighting-delight-strength-range', 'lighting-delight-strength-val', 0.45);
                    setSliderVal('lighting-delight-specular-range', 'lighting-delight-specular-val', 0.45);
                    setSliderVal('lighting-delight-shadow-range', 'lighting-delight-shadow-val', 0.45);
                } else if (preset === 'strong') {
                    setSliderVal('lighting-delight-strength-range', 'lighting-delight-strength-val', 0.95);
                    setSliderVal('lighting-delight-specular-range', 'lighting-delight-specular-val', 0.9);
                    setSliderVal('lighting-delight-shadow-range', 'lighting-delight-shadow-val', 0.9);
                } else {
                    setSliderVal('lighting-delight-strength-range', 'lighting-delight-strength-val', 0.75);
                    setSliderVal('lighting-delight-specular-range', 'lighting-delight-specular-val', 0.7);
                    setSliderVal('lighting-delight-shadow-range', 'lighting-delight-shadow-val', 0.7);
                }
            });
        });

        const bindDelightSlider = (rangeId: string, valId: string) => {
            document.getElementById(rangeId)?.addEventListener('input', (e) => {
                const v = parseFloat((e.target as HTMLInputElement).value);
                const readout = document.getElementById(valId);
                if (readout && Number.isFinite(v)) {
                    readout.textContent = `${Math.round(v * 100)}%`;
                }
            });
        };
        bindDelightSlider('lighting-delight-strength-range', 'lighting-delight-strength-val');
        bindDelightSlider('lighting-delight-specular-range', 'lighting-delight-specular-val');
        bindDelightSlider('lighting-delight-shadow-range', 'lighting-delight-shadow-val');

        document.getElementById('lighting-delight-apply-btn')?.addEventListener('click', async () => {
            if (Renderer.Get.getActiveMeshType() !== MeshType.TriangleMesh || this._isDelightBusy || !this._appContext) {
                return;
            }
            const strength = parseFloat((document.getElementById('lighting-delight-strength-range') as HTMLInputElement | null)?.value ?? '0.75');
            const specularRemoval = parseFloat((document.getElementById('lighting-delight-specular-range') as HTMLInputElement | null)?.value ?? '0.7');
            const shadowLift = parseFloat((document.getElementById('lighting-delight-shadow-range') as HTMLInputElement | null)?.value ?? '0.7');
            this._isDelightBusy = true;
            this._syncLightingUI(Renderer.Get.getSceneLights(), Renderer.Get.getSelectedLightId());
            try {
                await this._appContext.applyDelight({
                    algorithm: 'fast',
                    strength: Number.isFinite(strength) ? strength : 0.75,
                    specularRemoval: Number.isFinite(specularRemoval) ? specularRemoval : 0.7,
                    shadowLift: Number.isFinite(shadowLift) ? shadowLift : 0.7,
                    brightnessOffset: 0,
                });
            } finally {
                this._isDelightBusy = false;
                this._syncLightingUI(Renderer.Get.getSceneLights(), Renderer.Get.getSelectedLightId());
            }
        });

        document.getElementById('lighting-delight-view-delighted')?.addEventListener('click', () => {
            if (this._isDelightBusy || !this._appContext) return;
            void this._appContext.toggleDelightTexture(true).finally(() => {
                this._syncLightingUI(Renderer.Get.getSceneLights(), Renderer.Get.getSelectedLightId());
            });
            this._syncLightingUI(Renderer.Get.getSceneLights(), Renderer.Get.getSelectedLightId());
        });

        document.getElementById('lighting-delight-view-original')?.addEventListener('click', () => {
            if (this._isDelightBusy || !this._appContext) return;
            void this._appContext.toggleDelightTexture(false).finally(() => {
                this._syncLightingUI(Renderer.Get.getSceneLights(), Renderer.Get.getSelectedLightId());
            });
            this._syncLightingUI(Renderer.Get.getSceneLights(), Renderer.Get.getSelectedLightId());
        });

        document.getElementById('light-settings-close')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this._closeLightSettingsModal();
        });

        document.getElementById('light-settings-delete-btn')?.addEventListener('click', () => {
            if (!this._editingLightId) return;
            const light = Renderer.Get.getSceneLight(this._editingLightId);
            const name = light?.name ?? this._editingLightId;
            if (Renderer.Get.deleteSceneLight(this._editingLightId)) {
                this._closeLightSettingsModal();
                AppConsole.info(LOC('lighting.deleted_light', { name }));
            }
        });

        document.getElementById('light-settings-name')?.addEventListener('input', (e) => {
            if (!this._editingLightId) return;
            Renderer.Get.updateSceneLight(this._editingLightId, {
                name: (e.target as HTMLInputElement).value,
            });
        });

        document.getElementById('light-settings-enabled')?.addEventListener('change', (e) => {
            if (!this._editingLightId) return;
            Renderer.Get.updateSceneLight(this._editingLightId, {
                enabled: (e.target as HTMLInputElement).checked,
            });
        });

        document.querySelectorAll<HTMLButtonElement>('[data-light-type]').forEach((btn) => {
            btn.addEventListener('click', () => {
                if (!this._editingLightId) return;
                const t = btn.dataset.lightType as TSceneLightType | undefined;
                if (!t) return;
                Renderer.Get.updateSceneLight(this._editingLightId, { type: t });
            });
        });

        document.getElementById('light-unlock-aim-btn')?.addEventListener('click', () => {
            if (!this._editingLightId) return;
            Renderer.Get.updateSceneLight(this._editingLightId, { lockedTarget: null });
        });

        const bindNumField = (id: string, apply: (val: number) => void) => {
            document.getElementById(id)?.addEventListener('input', (e) => {
                if (!this._editingLightId) return;
                const v = parseFloat((e.target as HTMLInputElement).value);
                if (Number.isFinite(v)) {
                    apply(v);
                }
            });
        };
        bindNumField('light-pos-x', (v) => Renderer.Get.updateSceneLight(this._editingLightId!, { position: { x: v } }));
        bindNumField('light-pos-y', (v) => Renderer.Get.updateSceneLight(this._editingLightId!, { position: { y: v } }));
        bindNumField('light-pos-z', (v) => Renderer.Get.updateSceneLight(this._editingLightId!, { position: { z: v } }));
        bindNumField('light-rot-x', (v) => Renderer.Get.updateSceneLight(this._editingLightId!, { rotationDeg: { x: v } }));
        bindNumField('light-rot-y', (v) => Renderer.Get.updateSceneLight(this._editingLightId!, { rotationDeg: { y: v } }));
        bindNumField('light-rot-z', (v) => Renderer.Get.updateSceneLight(this._editingLightId!, { rotationDeg: { z: v } }));

        document.getElementById('light-color-input')?.addEventListener('input', (e) => {
            if (!this._editingLightId) return;
            Renderer.Get.updateSceneLight(this._editingLightId, {
                colorHex: (e.target as HTMLInputElement).value,
            });
        });

        document.getElementById('light-intensity-range')?.addEventListener('input', (e) => {
            if (!this._editingLightId) return;
            Renderer.Get.updateSceneLight(this._editingLightId, {
                intensity: parseFloat((e.target as HTMLInputElement).value),
            });
        });

        document.getElementById('light-range-range')?.addEventListener('input', (e) => {
            if (!this._editingLightId) return;
            Renderer.Get.updateSceneLight(this._editingLightId, {
                range: parseFloat((e.target as HTMLInputElement).value),
            });
        });

        document.getElementById('light-spot-angle-range')?.addEventListener('input', (e) => {
            if (!this._editingLightId) return;
            Renderer.Get.updateSceneLight(this._editingLightId, {
                spotAngleDeg: parseFloat((e.target as HTMLInputElement).value),
            });
        });

        document.getElementById('light-cast-shadows')?.addEventListener('change', (e) => {
            if (!this._editingLightId) return;
            Renderer.Get.updateSceneLight(this._editingLightId, {
                castShadows: (e.target as HTMLInputElement).checked,
            });
        });

        document.getElementById('light-shadow-strength-range')?.addEventListener('input', (e) => {
            if (!this._editingLightId) return;
            Renderer.Get.updateSceneLight(this._editingLightId, {
                shadowStrength: parseFloat((e.target as HTMLInputElement).value),
            });
        });

        document.getElementById('light-shadow-softness-range')?.addEventListener('input', (e) => {
            if (!this._editingLightId) return;
            Renderer.Get.updateSceneLight(this._editingLightId, {
                shadowSoftness: parseFloat((e.target as HTMLInputElement).value),
            });
        });

        document.getElementById('light-shadow-bias-range')?.addEventListener('input', (e) => {
            if (!this._editingLightId) return;
            Renderer.Get.updateSceneLight(this._editingLightId, {
                shadowBias: parseFloat((e.target as HTMLInputElement).value),
            });
        });

        const panel = document.getElementById('light-settings-popover');
        const header = document.getElementById('light-settings-header');
        if (panel && header) {
            header.addEventListener('mousedown', (e: MouseEvent) => {
                if ((e.target as HTMLElement).closest('.camera-settings-close-btn')) return;
                if (e.button !== 0) return;
                e.preventDefault();

                const rect = panel.getBoundingClientRect();
                const offsetX = e.clientX - rect.left;
                const offsetY = e.clientY - rect.top;
                header.classList.add('grabbing');
                document.body.style.userSelect = 'none';

                const onMouseMove = (moveEvent: MouseEvent) => {
                    const panelWidth = panel.offsetWidth || 308;
                    const panelHeight = panel.offsetHeight || 420;
                    const clampedX = Math.max(10, Math.min(window.innerWidth - panelWidth - 10, moveEvent.clientX - offsetX));
                    const clampedY = Math.max(10, Math.min(window.innerHeight - panelHeight - 10, moveEvent.clientY - offsetY));
                    panel.style.left = `${clampedX}px`;
                    panel.style.top = `${clampedY}px`;
                    panel.style.right = 'auto';
                    this._lightModalPos = { x: clampedX, y: clampedY };
                };

                const onMouseUp = () => {
                    header.classList.remove('grabbing');
                    document.body.style.userSelect = '';
                    window.removeEventListener('mousemove', onMouseMove);
                    window.removeEventListener('mouseup', onMouseUp);
                };

                window.addEventListener('mousemove', onMouseMove);
                window.addEventListener('mouseup', onMouseUp);
            });
        }

        const delightPanel = document.getElementById('delight-settings-popover');
        const delightHeader = document.getElementById('delight-settings-header');
        if (delightPanel && delightHeader) {
            delightHeader.addEventListener('mousedown', (e: MouseEvent) => {
                if ((e.target as HTMLElement).closest('.camera-settings-close-btn')) return;
                if (e.button !== 0) return;
                e.preventDefault();

                const rect = delightPanel.getBoundingClientRect();
                const offsetX = e.clientX - rect.left;
                const offsetY = e.clientY - rect.top;
                delightHeader.classList.add('grabbing');
                document.body.style.userSelect = 'none';

                const onMouseMove = (moveEvent: MouseEvent) => {
                    const panelWidth = delightPanel.offsetWidth || 320;
                    const panelHeight = delightPanel.offsetHeight || 420;
                    const clampedX = Math.max(10, Math.min(window.innerWidth - panelWidth - 10, moveEvent.clientX - offsetX));
                    const clampedY = Math.max(10, Math.min(window.innerHeight - panelHeight - 10, moveEvent.clientY - offsetY));
                    delightPanel.style.left = `${clampedX}px`;
                    delightPanel.style.top = `${clampedY}px`;
                    delightPanel.style.right = 'auto';
                    this._delightModalPos = { x: clampedX, y: clampedY };
                };

                const onMouseUp = () => {
                    delightHeader.classList.remove('grabbing');
                    document.body.style.userSelect = '';
                    window.removeEventListener('mousemove', onMouseMove);
                    window.removeEventListener('mouseup', onMouseUp);
                };

                window.addEventListener('mousemove', onMouseMove);
                window.addEventListener('mouseup', onMouseUp);
            });
        }

        this._syncLightingUI(Renderer.Get.getSceneLights(), Renderer.Get.getSelectedLightId());
    }
}
