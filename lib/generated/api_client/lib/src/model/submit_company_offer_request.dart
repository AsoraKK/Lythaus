//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'submit_company_offer_request.g.dart';

/// SubmitCompanyOfferRequest
///
/// Properties:
/// * [body]
/// * [declaredCreationMode]
/// * [geoScope]
@BuiltValue()
abstract class SubmitCompanyOfferRequest implements Built<SubmitCompanyOfferRequest, SubmitCompanyOfferRequestBuilder> {
  @BuiltValueField(wireName: r'body')
  String get body;

  @BuiltValueField(wireName: r'declaredCreationMode')
  SubmitCompanyOfferRequestDeclaredCreationModeEnum get declaredCreationMode;
  // enum declaredCreationModeEnum {  human,  };

  @BuiltValueField(wireName: r'geoScope')
  SubmitCompanyOfferRequestGeoScopeEnum? get geoScope;
  // enum geoScopeEnum {  none,  };

  SubmitCompanyOfferRequest._();

  factory SubmitCompanyOfferRequest([void updates(SubmitCompanyOfferRequestBuilder b)]) = _$SubmitCompanyOfferRequest;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(SubmitCompanyOfferRequestBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<SubmitCompanyOfferRequest> get serializer => _$SubmitCompanyOfferRequestSerializer();
}

class _$SubmitCompanyOfferRequestSerializer implements PrimitiveSerializer<SubmitCompanyOfferRequest> {
  @override
  final Iterable<Type> types = const [SubmitCompanyOfferRequest, _$SubmitCompanyOfferRequest];

  @override
  final String wireName = r'SubmitCompanyOfferRequest';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    SubmitCompanyOfferRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'body';
    yield serializers.serialize(
      object.body,
      specifiedType: const FullType(String),
    );
    yield r'declaredCreationMode';
    yield serializers.serialize(
      object.declaredCreationMode,
      specifiedType: const FullType(SubmitCompanyOfferRequestDeclaredCreationModeEnum),
    );
    if (object.geoScope != null) {
      yield r'geoScope';
      yield serializers.serialize(
        object.geoScope,
        specifiedType: const FullType(SubmitCompanyOfferRequestGeoScopeEnum),
      );
    }
  }

  @override
  Object serialize(
    Serializers serializers,
    SubmitCompanyOfferRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required SubmitCompanyOfferRequestBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'body':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.body = valueDes;
          break;
        case r'declaredCreationMode':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(SubmitCompanyOfferRequestDeclaredCreationModeEnum),
          ) as SubmitCompanyOfferRequestDeclaredCreationModeEnum;
          result.declaredCreationMode = valueDes;
          break;
        case r'geoScope':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(SubmitCompanyOfferRequestGeoScopeEnum),
          ) as SubmitCompanyOfferRequestGeoScopeEnum;
          result.geoScope = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  SubmitCompanyOfferRequest deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = SubmitCompanyOfferRequestBuilder();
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

class SubmitCompanyOfferRequestDeclaredCreationModeEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'human')
  static const SubmitCompanyOfferRequestDeclaredCreationModeEnum human = _$submitCompanyOfferRequestDeclaredCreationModeEnum_human;

  static Serializer<SubmitCompanyOfferRequestDeclaredCreationModeEnum> get serializer => _$submitCompanyOfferRequestDeclaredCreationModeEnumSerializer;

  const SubmitCompanyOfferRequestDeclaredCreationModeEnum._(String name): super(name);

  static BuiltSet<SubmitCompanyOfferRequestDeclaredCreationModeEnum> get values => _$submitCompanyOfferRequestDeclaredCreationModeEnumValues;
  static SubmitCompanyOfferRequestDeclaredCreationModeEnum valueOf(String name) => _$submitCompanyOfferRequestDeclaredCreationModeEnumValueOf(name);
}

class SubmitCompanyOfferRequestGeoScopeEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'none')
  static const SubmitCompanyOfferRequestGeoScopeEnum none = _$submitCompanyOfferRequestGeoScopeEnum_none;

  static Serializer<SubmitCompanyOfferRequestGeoScopeEnum> get serializer => _$submitCompanyOfferRequestGeoScopeEnumSerializer;

  const SubmitCompanyOfferRequestGeoScopeEnum._(String name): super(name);

  static BuiltSet<SubmitCompanyOfferRequestGeoScopeEnum> get values => _$submitCompanyOfferRequestGeoScopeEnumValues;
  static SubmitCompanyOfferRequestGeoScopeEnum valueOf(String name) => _$submitCompanyOfferRequestGeoScopeEnumValueOf(name);
}
