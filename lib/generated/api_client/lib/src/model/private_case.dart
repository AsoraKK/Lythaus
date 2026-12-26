//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'private_case.g.dart';

/// PrivateCase
///
/// Properties:
/// * [caseId]
/// * [decisionId]
/// * [contentType]
/// * [recordedAt]
/// * [state]
/// * [appealId]
/// * [restoration]
@BuiltValue()
abstract class PrivateCase implements Built<PrivateCase, PrivateCaseBuilder> {
  @BuiltValueField(wireName: r'caseId')
  String get caseId;

  @BuiltValueField(wireName: r'decisionId')
  String get decisionId;

  @BuiltValueField(wireName: r'contentType')
  PrivateCaseContentTypeEnum get contentType;
  // enum contentTypeEnum {  post,  comment,  };

  @BuiltValueField(wireName: r'recordedAt')
  DateTime get recordedAt;

  @BuiltValueField(wireName: r'state')
  PrivateCaseStateEnum get state;
  // enum stateEnum {  eligible,  submitted,  triaged,  open,  closing,  extended,  resolved_allow,  resolved_retain,  unresolved,  restricted_review,  withdrawn,  };

  @BuiltValueField(wireName: r'appealId')
  String? get appealId;

  @BuiltValueField(wireName: r'restoration')
  PrivateCaseRestorationEnum? get restoration;
  // enum restorationEnum {  not_applicable,  restored,  content_changed_or_deleted,  independent_hold,  publication_rule_hold,  ,  };

  PrivateCase._();

  factory PrivateCase([void updates(PrivateCaseBuilder b)]) = _$PrivateCase;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(PrivateCaseBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<PrivateCase> get serializer => _$PrivateCaseSerializer();
}

class _$PrivateCaseSerializer implements PrimitiveSerializer<PrivateCase> {
  @override
  final Iterable<Type> types = const [PrivateCase, _$PrivateCase];

  @override
  final String wireName = r'PrivateCase';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    PrivateCase object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'caseId';
    yield serializers.serialize(
      object.caseId,
      specifiedType: const FullType(String),
    );
    yield r'decisionId';
    yield serializers.serialize(
      object.decisionId,
      specifiedType: const FullType(String),
    );
    yield r'contentType';
    yield serializers.serialize(
      object.contentType,
      specifiedType: const FullType(PrivateCaseContentTypeEnum),
    );
    yield r'recordedAt';
    yield serializers.serialize(
      object.recordedAt,
      specifiedType: const FullType(DateTime),
    );
    yield r'state';
    yield serializers.serialize(
      object.state,
      specifiedType: const FullType(PrivateCaseStateEnum),
    );
    yield r'appealId';
    yield object.appealId == null ? null : serializers.serialize(
      object.appealId,
      specifiedType: const FullType.nullable(String),
    );
    yield r'restoration';
    yield object.restoration == null ? null : serializers.serialize(
      object.restoration,
      specifiedType: const FullType.nullable(PrivateCaseRestorationEnum),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    PrivateCase object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required PrivateCaseBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'caseId':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.caseId = valueDes;
          break;
        case r'decisionId':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.decisionId = valueDes;
          break;
        case r'contentType':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(PrivateCaseContentTypeEnum),
          ) as PrivateCaseContentTypeEnum;
          result.contentType = valueDes;
          break;
        case r'recordedAt':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(DateTime),
          ) as DateTime;
          result.recordedAt = valueDes;
          break;
        case r'state':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(PrivateCaseStateEnum),
          ) as PrivateCaseStateEnum;
          result.state = valueDes;
          break;
        case r'appealId':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType.nullable(String),
          ) as String?;
          if (valueDes == null) continue;
          result.appealId = valueDes;
          break;
        case r'restoration':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType.nullable(PrivateCaseRestorationEnum),
          ) as PrivateCaseRestorationEnum?;
          if (valueDes == null) continue;
          result.restoration = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  PrivateCase deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = PrivateCaseBuilder();
    final serializedList = (serialized as Iterable<Object?>).toList();
    final unhandled = <Object?>[];
    _deserializeProperties(
      serializers,
      serialized,
      specifiedType: specifiedType,
      serializedList: serializedList,
      unhandled: unhandled,
      result: result,
    );
    return result.build();
  }
}

class PrivateCaseContentTypeEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'post')
  static const PrivateCaseContentTypeEnum post = _$privateCaseContentTypeEnum_post;
  @BuiltValueEnumConst(wireName: r'comment')
  static const PrivateCaseContentTypeEnum comment = _$privateCaseContentTypeEnum_comment;

  static Serializer<PrivateCaseContentTypeEnum> get serializer => _$privateCaseContentTypeEnumSerializer;

  const PrivateCaseContentTypeEnum._(String name): super(name);

  static BuiltSet<PrivateCaseContentTypeEnum> get values => _$privateCaseContentTypeEnumValues;
  static PrivateCaseContentTypeEnum valueOf(String name) => _$privateCaseContentTypeEnumValueOf(name);
}

class PrivateCaseStateEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'eligible')
  static const PrivateCaseStateEnum eligible = _$privateCaseStateEnum_eligible;
  @BuiltValueEnumConst(wireName: r'submitted')
  static const PrivateCaseStateEnum submitted = _$privateCaseStateEnum_submitted;
  @BuiltValueEnumConst(wireName: r'triaged')
  static const PrivateCaseStateEnum triaged = _$privateCaseStateEnum_triaged;
  @BuiltValueEnumConst(wireName: r'open')
  static const PrivateCaseStateEnum open = _$privateCaseStateEnum_open;
  @BuiltValueEnumConst(wireName: r'closing')
  static const PrivateCaseStateEnum closing = _$privateCaseStateEnum_closing;
  @BuiltValueEnumConst(wireName: r'extended')
  static const PrivateCaseStateEnum extended = _$privateCaseStateEnum_extended;
  @BuiltValueEnumConst(wireName: r'resolved_allow')
  static const PrivateCaseStateEnum resolvedAllow = _$privateCaseStateEnum_resolvedAllow;
  @BuiltValueEnumConst(wireName: r'resolved_retain')
  static const PrivateCaseStateEnum resolvedRetain = _$privateCaseStateEnum_resolvedRetain;
  @BuiltValueEnumConst(wireName: r'unresolved')
  static const PrivateCaseStateEnum unresolved = _$privateCaseStateEnum_unresolved;
  @BuiltValueEnumConst(wireName: r'restricted_review')
  static const PrivateCaseStateEnum restrictedReview = _$privateCaseStateEnum_restrictedReview;
  @BuiltValueEnumConst(wireName: r'withdrawn')
  static const PrivateCaseStateEnum withdrawn = _$privateCaseStateEnum_withdrawn;

  static Serializer<PrivateCaseStateEnum> get serializer => _$privateCaseStateEnumSerializer;

  const PrivateCaseStateEnum._(String name): super(name);

  static BuiltSet<PrivateCaseStateEnum> get values => _$privateCaseStateEnumValues;
  static PrivateCaseStateEnum valueOf(String name) => _$privateCaseStateEnumValueOf(name);
}

class PrivateCaseRestorationEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'not_applicable')
  static const PrivateCaseRestorationEnum notApplicable = _$privateCaseRestorationEnum_notApplicable;
  @BuiltValueEnumConst(wireName: r'restored')
  static const PrivateCaseRestorationEnum restored = _$privateCaseRestorationEnum_restored;
  @BuiltValueEnumConst(wireName: r'content_changed_or_deleted')
  static const PrivateCaseRestorationEnum contentChangedOrDeleted = _$privateCaseRestorationEnum_contentChangedOrDeleted;
  @BuiltValueEnumConst(wireName: r'independent_hold')
  static const PrivateCaseRestorationEnum independentHold = _$privateCaseRestorationEnum_independentHold;
  @BuiltValueEnumConst(wireName: r'publication_rule_hold')
  static const PrivateCaseRestorationEnum publicationRuleHold = _$privateCaseRestorationEnum_publicationRuleHold;
  @BuiltValueEnumConst(wireName: r'null')
  static const PrivateCaseRestorationEnum null_ = _$privateCaseRestorationEnum_null_;

  static Serializer<PrivateCaseRestorationEnum> get serializer => _$privateCaseRestorationEnumSerializer;

  const PrivateCaseRestorationEnum._(String name): super(name);

  static BuiltSet<PrivateCaseRestorationEnum> get values => _$privateCaseRestorationEnumValues;
  static PrivateCaseRestorationEnum valueOf(String name) => _$privateCaseRestorationEnumValueOf(name);
}
