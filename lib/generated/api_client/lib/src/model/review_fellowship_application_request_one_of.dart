//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'review_fellowship_application_request_one_of.g.dart';

/// ReviewFellowshipApplicationRequestOneOf
///
/// Properties:
/// * [outcome]
@BuiltValue()
abstract class ReviewFellowshipApplicationRequestOneOf implements Built<ReviewFellowshipApplicationRequestOneOf, ReviewFellowshipApplicationRequestOneOfBuilder> {
  @BuiltValueField(wireName: r'outcome')
  ReviewFellowshipApplicationRequestOneOfOutcomeEnum get outcome;
  // enum outcomeEnum {  recuse,  };

  ReviewFellowshipApplicationRequestOneOf._();

  factory ReviewFellowshipApplicationRequestOneOf([void updates(ReviewFellowshipApplicationRequestOneOfBuilder b)]) = _$ReviewFellowshipApplicationRequestOneOf;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(ReviewFellowshipApplicationRequestOneOfBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<ReviewFellowshipApplicationRequestOneOf> get serializer => _$ReviewFellowshipApplicationRequestOneOfSerializer();
}

class _$ReviewFellowshipApplicationRequestOneOfSerializer implements PrimitiveSerializer<ReviewFellowshipApplicationRequestOneOf> {
  @override
  final Iterable<Type> types = const [ReviewFellowshipApplicationRequestOneOf, _$ReviewFellowshipApplicationRequestOneOf];

  @override
  final String wireName = r'ReviewFellowshipApplicationRequestOneOf';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    ReviewFellowshipApplicationRequestOneOf object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'outcome';
    yield serializers.serialize(
      object.outcome,
      specifiedType: const FullType(ReviewFellowshipApplicationRequestOneOfOutcomeEnum),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    ReviewFellowshipApplicationRequestOneOf object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required ReviewFellowshipApplicationRequestOneOfBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'outcome':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(ReviewFellowshipApplicationRequestOneOfOutcomeEnum),
          ) as ReviewFellowshipApplicationRequestOneOfOutcomeEnum;
          result.outcome = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  ReviewFellowshipApplicationRequestOneOf deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = ReviewFellowshipApplicationRequestOneOfBuilder();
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

class ReviewFellowshipApplicationRequestOneOfOutcomeEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'recuse')
  static const ReviewFellowshipApplicationRequestOneOfOutcomeEnum recuse = _$reviewFellowshipApplicationRequestOneOfOutcomeEnum_recuse;

  static Serializer<ReviewFellowshipApplicationRequestOneOfOutcomeEnum> get serializer => _$reviewFellowshipApplicationRequestOneOfOutcomeEnumSerializer;

  const ReviewFellowshipApplicationRequestOneOfOutcomeEnum._(String name): super(name);

  static BuiltSet<ReviewFellowshipApplicationRequestOneOfOutcomeEnum> get values => _$reviewFellowshipApplicationRequestOneOfOutcomeEnumValues;
  static ReviewFellowshipApplicationRequestOneOfOutcomeEnum valueOf(String name) => _$reviewFellowshipApplicationRequestOneOfOutcomeEnumValueOf(name);
}
